import {
  AiError,
  buildJokeMessages,
  buildPromoMessages,
  buildQasimJokePrompt,
  buildQasimPromoPrompt,
  buildQasimReplyPrompt,
  buildReplyMessages,
  clampText,
  FALLBACK_JOKES,
  fallbackReply,
  generate,
  type ContextLine,
} from "./ai";
import { q, withLock } from "./db";
import {
  countPosts,
  countReplies,
  getGroup,
  getSettings,
  getState,
  listProjects,
  logActivity,
  pickProject,
  recentPostsForMemory,
  recordPost,
  recordReply,
  saveSettings,
  setState,
  updateGroup,
  upsertGroup,
  claimOnce,
} from "./store";
import {
  checkChatPermission,
  getChat,
  getMe,
  isForbiddenError,
  sendMessage,
  type TgChat,
  type TgUser,
} from "./telegram";
import type { Group, Project, Settings } from "./types";

/* ------------------------------ helpers ------------------------------ */

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hourInTz(d: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d);
    const h = parts.find((p) => p.type === "hour")?.value;
    return h === undefined ? d.getUTCHours() : Number(h) % 24;
  } catch {
    return d.getUTCHours();
  }
}

export function inQuietHours(settings: Settings, d = new Date()): boolean {
  const { quietStartHour: s, quietEndHour: e } = settings;
  if (s === null || e === null || s === e) return false;
  const h = hourInTz(d, settings.timezone);
  if (s < e) return h >= s && h < e;
  return h >= s || h < e; // wraps midnight
}

export function appendDisclosure(body: string, disclosure: string): string {
  const d = (disclosure || "").trim();
  if (!d) return body.trim();
  if (body.toLowerCase().includes("ai assistant") && body.includes(d.slice(0, 12))) return body.trim();
  return `${body.trim()}\n\n${d}`;
}

const ASKED_ABOUT_AI =
  /(\bai\b|\bbot\b|\brobot\b|\bhuman\b|\breal person\b|\bautomated\b|\bchatgpt\b|\bgpt\b|are you real|who('s| is) (this|typing)|is (this|that) (a )?(bot|ai|automated))/i;

export function shouldDiscloseReply(args: {
  settings: Settings;
  group: Pick<Group, "reply_count"> | null;
  isPrivateStranger: boolean;
  question: string;
  reply: string;
  priorPrivateReplies?: number;
}): boolean {
  const { settings } = args;
  switch (settings.replyDisclosure) {
    case "always":
      return true;
    case "first_per_chat":
      if (args.isPrivateStranger) return (args.priorPrivateReplies ?? 0) === 0;
      return (args.group?.reply_count ?? 0) === 0;
    case "when_asked":
      return ASKED_ABOUT_AI.test(args.question) || ASKED_ABOUT_AI.test(args.reply);
    default:
      return true;
  }
}

function nextPostDate(now: Date, s: Settings): Date {
  const base = Math.max(5, s.postingIntervalMinutes) * 60_000;
  const j = Math.max(0, Math.min(90, s.jitterPercent)) / 100;
  const factor = 1 + j * (Math.random() * 2 - 1);
  return new Date(now.getTime() + base * factor);
}

export function firstPostDate(now: Date, s: Settings): Date {
  const base = Math.max(5, Math.min(45, s.postingIntervalMinutes)) * 60_000;
  return new Date(now.getTime() + base * (0.15 + Math.random() * 0.55));
}

function displayName(u: TgUser | undefined | null): string {
  if (!u) return "someone";
  return u.username ? `@${u.username}` : u.first_name || "someone";
}

export function projectsText(projects: Project[]): string {
  return projects
    .filter((p) => p.enabled)
    .map((p) => {
      const links = [p.url, p.bot_username ? `@${p.bot_username.replace(/^@/, "")}` : ""]
        .filter(Boolean)
        .join(" · ");
      return `• ${p.name} — ${p.tagline}${links ? `\n  ${links}` : ""}`;
    })
    .join("\n");
}

/* --------------------------- permissions ----------------------------- */

export async function refreshGroupPermission(
  chatId: string,
  opts: {
    botId?: number;
    addedBy?: string | null;
    discoveredVia?: string;
    fallbackChat?: Partial<TgChat>;
  } = {},
): Promise<Group> {
  const cid = String(chatId);
  const existing = await getGroup(cid);
  const meId = opts.botId ?? (await getMe())?.id;
  if (!meId) throw new Error("Telegram bot is not configured");
  let canPost = false;
  let botIsAdmin = false;
  let inChat = true;
  let title = opts.fallbackChat?.title || existing?.title || "";
  let username = opts.fallbackChat?.username ?? existing?.username ?? null;
  let type = opts.fallbackChat?.type || existing?.type || "supergroup";
  let detail = "";
  try {
    const perm = await checkChatPermission(cid, meId);
    canPost = perm.canPost;
    botIsAdmin = perm.botIsAdmin;
    inChat = perm.inChat;
    title = perm.title || title;
    username = perm.username ?? username;
    type = perm.type || type;
    detail = perm.detail;
  } catch (e) {
    inChat = false;
    detail = e instanceof Error ? e.message : String(e);
  }
  let status: string;
  if (!inChat) status = "removed";
  else if (!canPost) status = "restricted";
  else if (existing && existing.enabled) status = "active";
  else if (existing && existing.status === "pending") status = "pending";
  else status = existing?.status === "restricted" ? "active" : existing?.status || "active";
  if (!existing && opts.addedBy && !canPost) status = "restricted";

  const g = await upsertGroup({
    chat_id: cid,
    title,
    username,
    type,
    can_post: canPost,
    bot_is_admin: botIsAdmin,
    status,
    last_error: canPost ? null : detail,
    added_by: opts.addedBy ?? undefined,
    discovered_via: opts.discoveredVia,
  });
  if (!inChat && g.enabled) {
    return (await updateGroup(cid, { enabled: false })) || g;
  }
  return g;
}

/* ----------------------------- one post ------------------------------ */

type PostOutcome = {
  chatId: string;
  title: string;
  kind: "promo" | "joke";
  project?: string;
  ok: boolean;
  status: "sent" | "dry" | "failed" | "skipped";
  provider?: string;
  text?: string;
  error?: string;
};

async function runPostForGroup(
  group: Group,
  settings: Settings,
  projects: Project[],
  kind: "promo" | "joke",
): Promise<PostOutcome> {
  const chatId = group.chat_id;
  let actualKind = kind;
  let project: Project | null = null;
  if (actualKind === "promo") {
    project = await pickProject();
    if (!project) actualKind = "joke";
  }
  const recent = settings.memorySize > 0 ? await recentPostsForMemory(settings.memorySize) : [];
  let body = "";
  let provider = "fallback";

  try {
    if (actualKind === "promo" && project) {
      const res = await generate(
        buildPromoMessages({ settings, project, allProjects: projects, recent }),
        {
          provider: settings.aiProvider,
          temperature: 0.9,
          maxTokens: 360,
          compact: buildQasimPromoPrompt({ settings, project, allProjects: projects, recent }),
        },
      );
      body = clampText(res.text, 620);
      provider = res.provider;
    } else {
      const res = await generate(buildJokeMessages({ settings, recent }), {
        provider: settings.aiProvider,
        temperature: 1.0,
        maxTokens: 260,
        compact: buildQasimJokePrompt({ settings, recent }),
      });
      body = clampText(res.text, 340);
      provider = res.provider;
    }
  } catch (e) {
    console.error("[herald:tick] AI failed, using fallback:", e instanceof AiError ? e.errors.join(" | ") : e);
    provider = "fallback";
    if (actualKind === "promo" && project) {
      const link = project.url || (project.bot_username ? `https://t.me/${project.bot_username.replace(/^@/, "")}` : "");
      body = `${project.tagline}.\n\nThat's ${project.name}${link ? ` — ${link}` : ""}${project.bot_username ? ` (or message @${project.bot_username.replace(/^@/, "")} on Telegram)` : ""}`;
    } else {
      body = FALLBACK_JOKES[Math.floor(Math.random() * FALLBACK_JOKES.length)];
    }
  }

  const text = appendDisclosure(body, settings.disclosure);
  const now = new Date();
  try {
    const res = await sendMessage(chatId, text);
    const status = res.dry ? "dry" : "sent";
    await logActivity({
      kind: actualKind,
      chat_id: chatId,
      chat_title: group.title,
      project_id: actualKind === "promo" && project ? project.id : null,
      project_name: actualKind === "promo" && project ? project.name : null,
      content: text,
      status,
      provider,
      triggered_by: "scheduler",
    });
    await recordPost(chatId, nextPostDate(now, settings).toISOString(), actualKind === "promo" && project ? project.id : null);
    return {
      chatId,
      title: group.title,
      kind: actualKind,
      project: project?.name,
      ok: true,
      status,
      provider,
      text,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logActivity({
      kind: actualKind,
      chat_id: chatId,
      chat_title: group.title,
      project_id: actualKind === "promo" && project ? project.id : null,
      project_name: actualKind === "promo" && project ? project.name : null,
      content: text,
      status: "failed",
      provider,
      triggered_by: "scheduler",
      meta: { error: msg },
    });
    const patch: Partial<Group> = {
      next_post_at: new Date(now.getTime() + 45 * 60_000).toISOString(),
    };
    if (isForbiddenError(e)) {
      patch.can_post = false;
      patch.status = "restricted";
      patch.last_error = msg;
    } else {
      patch.last_error = msg;
    }
    await updateGroup(chatId, patch);
    return {
      chatId,
      title: group.title,
      kind: actualKind,
      project: project?.name,
      ok: false,
      status: "failed",
      provider,
      text,
      error: msg,
    };
  }
}

/* -------------------------------- tick ------------------------------- */

export type TickResult = {
  ranAt: string;
  skipped: string | null;
  posted: PostOutcome[];
  due: number;
  notes: string[];
};

export async function runTick(opts: { trigger?: string; force?: boolean } = {}): Promise<TickResult> {
  const trigger = opts.trigger || "cron";
  return withLock<TickResult>(
    "tick",
    async () => {
      const now = new Date();
      const settings = await getSettings();
      const result: TickResult = {
        ranAt: now.toISOString(),
        skipped: null,
        posted: [],
        due: 0,
        notes: [],
      };

      if (!settings.postingEnabled && !opts.force) {
        result.skipped = "auto-posting is disabled";
        return result;
      }
      if (!opts.force && inQuietHours(settings, now)) {
        result.skipped = `quiet hours (${settings.quietStartHour}:00–${settings.quietEndHour}:00 ${settings.timezone})`;
        return result;
      }

      // Fill in missing schedules for enabled groups (first post happens soon, not instantly).
      const initRows = await q<{ chat_id: string }>(
        `update herald_groups
         set next_post_at = now() + (random() * 0.55 + 0.15) * make_interval(mins => greatest(5, least($1::int, 45)))
         where enabled and can_post and status = 'active' and next_post_at is null
         returning chat_id`,
        [settings.postingIntervalMinutes],
      );
      if (initRows.length) result.notes.push(`scheduled first post for ${initRows.length} group(s)`);

      const global24 = await countPosts({ hours: 24 });
      if (!opts.force && global24 >= settings.globalDailyPostCap) {
        result.skipped = `global 24h post cap reached (${global24}/${settings.globalDailyPostCap})`;
        return result;
      }

      const limit = opts.force ? 1 : Math.max(1, settings.maxPostsPerTick);
      const dueGroups = await q<Group>(
        `select * from herald_groups
         where enabled and can_post and status = 'active' and next_post_at is not null and next_post_at <= now()
         order by next_post_at asc
         limit $1`,
        [limit],
      );
      result.due = dueGroups.length;
      if (!dueGroups.length) {
        result.skipped = result.skipped || "no group is due for a post yet";
        return result;
      }

      const projects = await listProjects();
      for (const group of dueGroups) {
        if (!opts.force) {
          const g24 = await countPosts({ chatId: group.chat_id, hours: 24 });
          if (g24 >= settings.maxPostsPerGroupPerDay) {
            await updateGroup(group.chat_id, {
              next_post_at: new Date(now.getTime() + 2 * 3600_000).toISOString(),
            });
            result.notes.push(`${group.title || group.chat_id}: daily cap reached (${g24}), pushed 2h`);
            continue;
          }
        }
        const kind: "promo" | "joke" =
          Math.random() * 100 < Math.max(0, Math.min(100, settings.jokeRatio)) ? "joke" : "promo";
        const outcome = await runPostForGroup(group, settings, projects, kind);
        result.posted.push(outcome);
      }
      return result;
    },
    () => ({
      ranAt: new Date().toISOString(),
      skipped: "another tick is already running",
      posted: [],
      due: 0,
      notes: [],
    }),
  );
}

/* ------------------------- single manual post ------------------------ */

export async function sendPostNow(
  chatId: string,
  kind: "promo" | "joke",
  trigger = "manual",
): Promise<PostOutcome> {
  const group = await getGroup(chatId);
  if (!group) throw new Error("Unknown group");
  if (group.status === "removed") throw new Error("Bot is not in this chat");
  const settings = await getSettings();
  const projects = await listProjects();
  return runPostForGroup(group, settings, projects, kind);
}

/* --------------------------- telegram types -------------------------- */

export type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  text?: string;
  caption?: string;
  message_thread_id?: number;
  reply_to_message?: TgMessage;
  new_chat_members?: TgUser[];
  left_chat_member?: TgUser;
  new_chat_title?: string;
  migrate_to_chat_id?: number;
};

export type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  channel_post?: TgMessage;
  my_chat_member?: {
    chat: TgChat;
    from: TgUser;
    date: number;
    old_chat_member: { status: string };
    new_chat_member: { status: string };
  };
};

/* --------------------------- webhook logic --------------------------- */

async function handleMembership(
  ev: NonNullable<TgUpdate["my_chat_member"]>,
  settings: Settings,
  botId: number,
): Promise<void> {
  const chat = ev.chat;
  if (!["group", "supergroup", "channel"].includes(chat.type)) return;
  const cid = String(chat.id);
  const newStatus = ev.new_chat_member.status;
  const added = ["member", "administrator"].includes(newStatus);
  const adder = ev.from;
  const isOwner =
    String(adder.id) === String(settings.ownerTelegramId) ||
    (adder.username || "").toLowerCase() === settings.ownerUsername.toLowerCase().replace(/^@/, "");
  const adderLabel = `${displayName(adder)} (${adder.id})`;

  if (!added) {
    const existing = await getGroup(cid);
    const gone = newStatus === "left" || newStatus === "kicked";
    await upsertGroup({
      chat_id: cid,
      title: chat.title,
      username: chat.username ?? null,
      type: chat.type,
      can_post: false,
      enabled: false,
      status: gone ? "removed" : "restricted",
      last_error: `bot is ${newStatus} in this chat`,
      added_by: existing?.added_by ?? adderLabel,
      discovered_via: "my_chat_member",
    });
    return;
  }

  const g = await refreshGroupPermission(cid, {
    botId,
    addedBy: adderLabel,
    discoveredVia: "my_chat_member",
    fallbackChat: chat,
  });

  if (!g.can_post || g.status === "removed") {
    await updateGroup(cid, { enabled: false });
    return;
  }

  const autoEnable = isOwner && settings.autoEnableOwnerAddedGroups;
  if (autoEnable) {
    await updateGroup(cid, {
      enabled: true,
      replies_enabled: settings.autoDetectReplies,
      status: "active",
      next_post_at: g.next_post_at ?? firstPostDate(new Date(), settings).toISOString(),
    });
  } else if (!g.enabled) {
    // Default behaviour: adding the bot to a chat NEVER starts posting by itself.
    // It waits in "pending" until the owner approves it in the dashboard (or bulk-approves pending chats).
    await updateGroup(cid, { enabled: false, status: "pending" });
  }
}

type CtxItem = ContextLine & { ts: number };

async function loadContext(chatId: string): Promise<CtxItem[]> {
  return (await getState<CtxItem[]>(`ctx:${chatId}`).catch(() => null)) || [];
}

async function pushContext(chatId: string, item: CtxItem): Promise<void> {
  const ctx = await loadContext(chatId);
  ctx.push(item);
  await setState(`ctx:${chatId}`, ctx.slice(-12)).catch(() => {});
}

async function replyInGroup(args: {
  msg: TgMessage;
  settings: Settings;
  group: Group;
  question: string;
  projects: Project[];
  botUsername: string;
  triggerName: string;
}): Promise<void> {
  const { msg, settings, group, question, projects, botUsername, triggerName } = args;
  const chatId = group.chat_id;
  const user = displayName(msg.from);
  const now = Date.now();

  // reply guards
  if (group.last_reply_at && now - new Date(group.last_reply_at).getTime() < settings.replyCooldownSeconds * 1000) {
    return;
  }
  const g24 = await countReplies({ chatId, hours: 24 });
  if (g24 >= settings.maxRepliesPerGroupPerDay) return;
  const globalHour = await countReplies({ hours: 1 });
  if (globalHour >= settings.globalHourlyReplyCap) return;

  const listedProjects = projects.filter((p) => p.enabled);
  let body = "";
  let provider = "command";

  const cmd = question.trim().toLowerCase().split(/\s+/)[0];
  if (cmd === "/projects" || cmd === "/promo" || cmd === "/start" || cmd === "/help" || cmd === "help") {
    if (cmd === "/help") {
      body = `I'm ${settings.botName}, an AI assistant posting for @${settings.ownerUsername}. Tag me with a question and I'll answer. I also post occasional updates about @${settings.ownerUsername}'s projects. Command: /projects.`;
    } else {
      body = `Things @${settings.ownerUsername} makes:\n\n${projectsText(listedProjects)}`;
    }
  } else {
    const ctx = (await loadContext(chatId)).filter((c) => c.ts !== msg.date * 1000);
    try {
      const replyArgs = {
        settings,
        projects: listedProjects,
        group: { title: group.title, type: group.type },
        context: ctx,
        user,
        question,
        repliedTo: msg.reply_to_message?.from?.is_bot ? msg.reply_to_message.text : undefined,
        chatKind: "group" as const,
      };
      const res = await generate(buildReplyMessages(replyArgs), {
        provider: settings.aiProvider,
        temperature: 0.75,
        maxTokens: 420,
        compact: buildQasimReplyPrompt(replyArgs),
      });
      body = clampText(res.text, 900);
      provider = res.provider;
    } catch (e) {
      console.error("[herald:reply] AI failed:", e instanceof AiError ? e.errors.join(" | ") : e);
      body = fallbackReply(settings, listedProjects, question);
      provider = "fallback";
    }
  }

  const disclose = shouldDiscloseReply({
    settings,
    group,
    isPrivateStranger: false,
    question,
    reply: body,
  });
  const text = disclose ? appendDisclosure(body, settings.disclosure) : body;

  try {
    const res = await sendMessage(chatId, text, {
      replyTo: msg.message_id,
      threadId: msg.message_thread_id,
    });
    await logActivity({
      kind: "reply",
      chat_id: chatId,
      chat_title: group.title,
      content: text,
      status: res.dry ? "dry" : "sent",
      provider,
      triggered_by: `mention ${triggerName} (${user})`,
      meta: { question, revealAi: disclose },
    });
    await recordReply(chatId);
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    await logActivity({
      kind: "reply",
      chat_id: chatId,
      chat_title: group.title,
      content: text,
      status: "failed",
      provider,
      triggered_by: `mention ${triggerName} (${user})`,
      meta: { question, error: err },
    });
    if (isForbiddenError(e)) {
      await updateGroup(chatId, { can_post: false, status: "restricted", last_error: err });
    }
  }
}

async function handleGroupMessage(
  msg: TgMessage,
  settings: Settings,
  me: TgUser | null,
): Promise<void> {
  const chat = msg.chat;
  const cid = String(chat.id);
  const from = msg.from;
  if (!from || from.is_bot) return;
  // ignore service messages
  if (msg.new_chat_members || msg.left_chat_member || msg.new_chat_title || msg.migrate_to_chat_id) return;

  const text = (msg.text || msg.caption || "").trim();
  const found = await getGroup(cid);
  let group: Group;
  if (!found) {
    try {
      group = await refreshGroupPermission(cid, {
        botId: me?.id,
        discoveredVia: "message",
        fallbackChat: chat,
      });
    } catch {
      group = await upsertGroup({
        chat_id: cid,
        title: chat.title || "",
        username: chat.username ?? null,
        type: chat.type,
        enabled: false,
        replies_enabled: settings.autoDetectReplies,
        discovered_via: "message",
      });
    }
  } else {
    group = found;
    // periodically re-verify posting permission (throttled to every 6h)
    const stale = Date.now() - new Date(group.updated_at).getTime() > 6 * 3600_000;
    if (stale && me) {
      group = await refreshGroupPermission(cid, { botId: me.id }).catch(() => found);
    }
    if ((chat.title && chat.title !== group.title) || (chat.username || null) !== group.username) {
      group = await upsertGroup({
        chat_id: cid,
        title: chat.title || group.title,
        username: chat.username ?? group.username,
        type: chat.type,
      });
    }
  }

  const botUsername = (me?.username || process.env.TELEGRAM_BOT_USERNAME || "").replace(/^@/, "");
  const mentioned =
    !!botUsername &&
    new RegExp(`(^|[^A-Za-z0-9_])@${escapeRegExp(botUsername)}\\b`, "i").test(text);
  const repliedToBot = !!me && msg.reply_to_message?.from?.id === me.id;
  const isTrigger = mentioned || repliedToBot;
  const isCommand = text.startsWith("/");

  // keep short chat context for better replies (only normal chat text)
  if (text && !isCommand) {
    await pushContext(cid, { u: displayName(from), t: text.slice(0, 320), ts: msg.date * 1000 });
  }

  if (!isTrigger) return;
  // "pending" = the bot was added to this chat but the owner has not approved it yet: stay silent.
  if (!settings.repliesEnabled || !group.replies_enabled || group.status === "removed" || group.status === "pending") return;

  let question = text;
  if (botUsername) {
    question = question.replace(new RegExp(`@${escapeRegExp(botUsername)}\\b`, "gi"), " ").trim();
  }
  if (!question && repliedToBot && msg.reply_to_message?.text) {
    question = msg.reply_to_message.text.slice(0, 300);
  }
  const projects = await listProjects();
  await replyInGroup({ msg, settings, group, question, projects, botUsername, triggerName: "group" });
}

async function sendOwnerSummary(chatId: string): Promise<void> {
  const settings = await getSettings();
  const groups = await q<{ enabled: number; total: number }>(
    `select count(*) filter (where enabled)::int as enabled, count(*)::int as total from herald_groups where status <> 'removed'`,
  );
  const posts24 = await countPosts({ hours: 24 });
  const replies24 = await countReplies({ hours: 24 });
  const g = groups[0];
  const text =
    `${settings.botName} status\n` +
    `Auto-posting: ${settings.postingEnabled ? "on" : "paused"}\n` +
    `Groups: ${g?.enabled ?? 0} enabled / ${g?.total ?? 0} known\n` +
    `Last 24h: ${posts24} posts, ${replies24} replies\n` +
    `Schedule: ~${settings.postingIntervalMinutes} min/group, max ${settings.maxPostsPerGroupPerDay}/day/group\n` +
    `Full control: the web dashboard.`;
  await sendMessage(chatId, text);
}

async function handlePrivateMessage(
  msg: TgMessage,
  settings: Settings,
  me: TgUser | null,
): Promise<void> {
  const from = msg.from;
  if (!from || from.is_bot) return;
  const text = (msg.text || "").trim();
  const cid = String(msg.chat.id);
  const fromOwner =
    String(from.id) === String(settings.ownerTelegramId) ||
    (from.username || "").toLowerCase() === settings.ownerUsername.toLowerCase().replace(/^@/, "");

  if (fromOwner) {
    const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, "");
    try {
      if (cmd === "/status" || cmd === "/start") {
        await sendOwnerSummary(cid);
        if (cmd === "/start") {
          await sendMessage(
            cid,
            `Commands: /status /pause /resume /post /tick\nEverything else (groups, projects, schedule, logs) lives in the web dashboard.`,
          );
        }
        return;
      }
      if (cmd === "/pause") {
        await saveSettings({ postingEnabled: false });
        await sendMessage(cid, "⏸ Auto-posting paused. Replies still work. /resume to continue.");
        return;
      }
      if (cmd === "/resume") {
        await saveSettings({ postingEnabled: true });
        await sendMessage(cid, "▶️ Auto-posting resumed.");
        return;
      }
      if (cmd === "/tick") {
        const r = await runTick({ trigger: "owner" });
        await sendMessage(
          cid,
          `Tick: ${r.skipped ? `skipped — ${r.skipped}` : `${r.posted.length} posted (${r.posted.map((p) => `${p.kind}→${p.title || p.chatId}:${p.status}`).join(", ") || "none"})`}`,
        );
        return;
      }
      if (cmd === "/post") {
        const next = await q<Group>(
          `select * from herald_groups where enabled and can_post and status = 'active' order by last_post_at asc nulls first limit 1`,
        );
        if (!next.length) {
          await sendMessage(cid, "No enabled group available. Enable one in the dashboard first.");
          return;
        }
        const out = await sendPostNow(next[0].chat_id, "promo", "owner:/post");
        await sendMessage(
          cid,
          out.ok
            ? `Posted ${out.kind}${out.project ? ` for ${out.project}` : ""} in ${out.title || out.chatId}.`
            : `Post failed: ${out.error}`,
        );
        return;
      }
      if (cmd === "/help") {
        await sendMessage(
          cid,
          `I'm ${settings.botName}, your AI posting bot.\n\n/status — bot status\n/pause — pause auto-posting\n/resume — resume auto-posting\n/post — post a promo now\n/tick — run the scheduler now\n\nGroups, projects, schedule, logs: open the web dashboard.`,
        );
        return;
      }
      await sendMessage(
        cid,
        `I only take a few commands here: /status /pause /resume /post /tick. Manage everything else in the dashboard.`,
      );
    } catch (e) {
      await sendMessage(cid, `Something went wrong: ${e instanceof Error ? e.message : String(e)}`).catch(
        () => {},
      );
    }
    return;
  }

  // non-owner DM: answer with the same AI persona, lightly rate limited
  if (!settings.repliesEnabled) return;
  const key = `dm:${from.id}`;
  const log = (await getState<number[]>(key).catch(() => null)) || [];
  const recent = log.filter((t) => Date.now() - t < 3600_000);
  if (recent.length >= 6) return;

  const projects = (await listProjects()).filter((p) => p.enabled);
  let body = "";
  let provider = "fallback";
  try {
    const replyArgs = {
      settings,
      projects,
      group: null,
      context: [],
      user: displayName(from),
      question: text || "(empty message)",
      chatKind: "private" as const,
    };
    const res = await generate(buildReplyMessages(replyArgs), {
      provider: settings.aiProvider,
      temperature: 0.75,
      maxTokens: 420,
      compact: buildQasimReplyPrompt(replyArgs),
    });
    body = clampText(res.text, 900);
    provider = res.provider;
  } catch {
    body = fallbackReply(settings, projects, text);
  }
  const disclose = shouldDiscloseReply({
    settings,
    group: null,
    isPrivateStranger: true,
    question: text,
    reply: body,
    priorPrivateReplies: log.length,
  });
  const finalText = disclose ? appendDisclosure(body, settings.disclosure) : body;
  try {
    const res = await sendMessage(cid, finalText);
    await logActivity({
      kind: "reply",
      chat_id: cid,
      chat_title: displayName(from),
      content: finalText,
      status: res.dry ? "dry" : "sent",
      provider,
      triggered_by: `dm (${displayName(from)})`,
      meta: { question: text, revealAi: disclose },
    });
    await setState(key, [...recent, Date.now()].slice(-20));
  } catch (e) {
    console.error("[herald:dm] failed", e);
  }
}

/**
 * Process one Telegram update. Never throws: returns a short outcome note for logs.
 */
export async function handleUpdate(update: TgUpdate): Promise<string> {
  try {
    if (!update || typeof update.update_id !== "number") return "invalid";
    const fresh = await claimOnce(`upd:${update.update_id}`);
    if (!fresh) return "duplicate";
    const settings = await getSettings();
    const me = await getMe();

    if (update.my_chat_member) {
      if (!me) return "no bot identity";
      await handleMembership(update.my_chat_member, settings, me.id);
      return "membership";
    }
    if (update.channel_post) {
      const chat = update.channel_post.chat;
      const existing = await getGroup(String(chat.id));
      if (!existing) {
        await refreshGroupPermission(String(chat.id), {
          botId: me?.id,
          discoveredVia: "channel_post",
          fallbackChat: chat,
        }).catch(() => {});
      }
      return "channel_post";
    }
    const msg = update.message;
    if (!msg) return "ignored";
    if (msg.chat.type === "private") {
      await handlePrivateMessage(msg, settings, me);
      return "private";
    }
    if (msg.chat.type === "group" || msg.chat.type === "supergroup") {
      await handleGroupMessage(msg, settings, me);
      return "group";
    }
    return "ignored";
  } catch (e) {
    console.error("[herald:update] error", e);
    return `error: ${e instanceof Error ? e.message : String(e)}`;
  }
}
