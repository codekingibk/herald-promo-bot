import { getState, setState } from "./store";

export class TgError extends Error {
  code: number;
  description: string;
  parameters?: Record<string, unknown>;
  constructor(code: number, description: string, parameters?: Record<string, unknown>) {
    super(`Telegram ${code}: ${description}`);
    this.code = code;
    this.description = description;
    this.parameters = parameters;
  }
}

export function hasToken(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

export function isDryRun(): boolean {
  return process.env.TELEGRAM_DRY_RUN === "1" || process.env.TELEGRAM_DRY_RUN === "true";
}

export async function tg<T = unknown>(
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new TgError(401, "TELEGRAM_BOT_TOKEN is not set");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(15_000),
  });
  let data: {
    ok?: boolean;
    result?: T;
    error_code?: number;
    description?: string;
    parameters?: Record<string, unknown>;
  };
  try {
    data = await res.json();
  } catch {
    throw new TgError(res.status, `non-JSON response from ${method}`);
  }
  if (!data.ok) {
    throw new TgError(data.error_code || res.status, data.description || `${method} failed`, data.parameters);
  }
  return data.result as T;
}

export type TgUser = { id: number; is_bot: boolean; first_name: string; username?: string };
export type TgChat = {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  permissions?: Record<string, boolean>;
};
export type TgChatMember = {
  status: string;
  can_send_messages?: boolean;
  can_post_messages?: boolean;
  can_edit_messages?: boolean;
  user?: TgUser;
};

export async function getMe(force = false): Promise<TgUser | null> {
  if (!hasToken()) return null;
  if (!force) {
    const cached = await getState<{ at: number; me: TgUser }>("tg:me").catch(() => null);
    if (cached && Date.now() - cached.at < 30 * 60_000) return cached.me;
  }
  try {
    const me = await tg<TgUser>("getMe");
    await setState("tg:me", { at: Date.now(), me }).catch(() => {});
    return me;
  } catch (e) {
    console.error("[herald:tg] getMe failed", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function sendMessage(
  chatId: string | number,
  text: string,
  opts: {
    replyTo?: number;
    threadId?: number;
    disablePreview?: boolean;
  } = {},
): Promise<{ message_id: number; dry: boolean }> {
  if (isDryRun()) {
    return { message_id: 0, dry: true };
  }
  const params: Record<string, unknown> = {
    chat_id: String(chatId),
    text,
    link_preview_options: { is_disabled: opts.disablePreview ?? false },
  };
  if (opts.replyTo) {
    params.reply_parameters = { message_id: opts.replyTo, allow_sending_without_reply: true };
  }
  if (opts.threadId) params.message_thread_id = opts.threadId;
  const res = await tg<{ message_id: number }>("sendMessage", params);
  return { message_id: res.message_id, dry: false };
}

export async function getChat(chatId: string | number): Promise<TgChat> {
  return tg<TgChat>("getChat", { chat_id: String(chatId) });
}

export async function getChatMember(chatId: string | number, userId: number): Promise<TgChatMember | null> {
  try {
    return await tg<TgChatMember>("getChatMember", { chat_id: String(chatId), user_id: userId });
  } catch (e) {
    if (e instanceof TgError && (e.code === 400 || e.code === 403)) return null;
    throw e;
  }
}

export async function getChatAdministrators(chatId: string | number): Promise<TgChatMember[]> {
  try {
    return await tg<TgChatMember[]>("getChatAdministrators", { chat_id: String(chatId) });
  } catch {
    return [];
  }
}

export type ChatPermission = {
  canPost: boolean;
  botIsAdmin: boolean;
  inChat: boolean;
  title: string;
  username: string | null;
  type: string;
  detail: string;
};

/**
 * Ask Telegram whether the bot is allowed to post in a chat right now.
 * Admin bots can post even when members are muted; channels need admin + can_post_messages.
 */
export async function checkChatPermission(chatId: string | number, botId: number): Promise<ChatPermission> {
  const chat = await getChat(chatId);
  const member = await getChatMember(chatId, botId);
  const status = member?.status || "left";
  const botIsAdmin = status === "administrator" || status === "creator";
  const title = chat.title || "";
  const username = chat.username || null;
  let canPost = false;
  let detail = "";
  if (chat.type === "channel") {
    canPost = botIsAdmin && member?.can_post_messages !== false;
    detail = canPost ? "bot is admin and can post" : "bot must be a channel admin with post permission";
  } else if (chat.type === "private") {
    canPost = true;
    detail = "private chat";
  } else {
    const membersMuted = chat.permissions?.can_send_messages === false;
    if (botIsAdmin) {
      canPost = true;
      detail = "bot is admin";
    } else if (membersMuted) {
      canPost = false;
      detail = "chat is read-only for non-admins";
    } else if (status === "restricted" && member?.can_send_messages === false) {
      canPost = false;
      detail = "bot is restricted from sending messages";
    } else if (status === "left" || status === "kicked") {
      canPost = false;
      detail = "bot is not in the chat";
    } else {
      canPost = true;
      detail = "members can send messages";
    }
  }
  const inChat = ["member", "administrator", "creator", "restricted"].includes(status);
  return { canPost, botIsAdmin, inChat, title, username, type: chat.type, detail };
}

export function isForbiddenError(e: unknown): boolean {
  if (!(e instanceof TgError)) return false;
  const d = e.description.toLowerCase();
  return (
    e.code === 403 ||
    ["chat_write_forbidden", "not enough rights", "have no rights", "bot was blocked", "chat not found", "bot was kicked", "not a member"].some(
      (s) => d.includes(s),
    )
  );
}

/* --------------------------- bot configuration --------------------------- */

export async function setWebhook(baseUrl: string, secret: string): Promise<unknown> {
  return tg("setWebhook", {
    url: `${baseUrl.replace(/\/+$/, "")}/api/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "channel_post", "my_chat_member"],
    drop_pending_updates: true,
  });
}

export async function getWebhookInfo(): Promise<{
  url?: string;
  pending_update_count?: number;
  last_error_date?: number;
  last_error_message?: string;
} | null> {
  if (!hasToken()) return null;
  try {
    return await tg("getWebhookInfo");
  } catch {
    return null;
  }
}

export async function configureBotProfile(opts: {
  botName: string;
  ownerUsername: string;
  botUsername?: string;
}): Promise<void> {
  const { botName, ownerUsername, botUsername } = opts;
  await tg("setMyDescription", {
    description:
      `I'm ${botName}, an AI assistant for @${ownerUsername}. I post updates from @${ownerUsername}'s projects and answer your questions when you tag me. Powered by AI — I'm a bot, not @${ownerUsername}.`,
  });
  await tg("setMyShortDescription", {
    description: `AI assistant for @${ownerUsername} — project updates, jokes and answers when tagged.`,
  });
  const publicCommands = [
    { command: "projects", description: "See what I'm posting about" },
    { command: "help", description: "What I do and how to use me" },
  ];
  const ownerCommands = [
    { command: "status", description: "Bot status" },
    { command: "pause", description: "Pause auto-posting" },
    { command: "resume", description: "Resume auto-posting" },
    { command: "post", description: "Queue a promo post now" },
    { command: "tick", description: "Run the posting scheduler now" },
  ];
  await tg("setMyCommands", { commands: publicCommands });
  const ownerId = process.env.OWNER_TELEGRAM_ID || "7793926320";
  await tg("setMyCommands", {
    commands: ownerCommands,
    scope: { type: "chat", chat_id: Number(ownerId) },
  });
  await tg("setChatMenuButton", { menu_button: { type: "commands" } }).catch(() => {});
}
