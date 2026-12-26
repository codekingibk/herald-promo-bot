export type AiProviderPref = "auto" | "qasim" | "pollinations" | "groq" | "gemini";
export type ReplyDisclosure = "always" | "first_per_chat" | "when_asked";

export type Settings = {
  botName: string;
  disclosure: string;
  ownerUsername: string;
  ownerTelegramId: string;

  postingEnabled: boolean;
  postingIntervalMinutes: number;
  jitterPercent: number;
  maxPostsPerGroupPerDay: number;
  globalDailyPostCap: number;
  jokeRatio: number;
  maxPostsPerTick: number;

  repliesEnabled: boolean;
  replyCooldownSeconds: number;
  maxRepliesPerGroupPerDay: number;
  globalHourlyReplyCap: number;
  replyDisclosure: ReplyDisclosure;

  timezone: string;
  quietStartHour: number | null;
  quietEndHour: number | null;

  autoEnableOwnerAddedGroups: boolean;
  autoDetectReplies: boolean;

  tone: string;
  language: string;
  customInstructions: string;
  aiProvider: AiProviderPref;
  memorySize: number;
};

export const DEFAULT_OWNER_TG_ID = "7793926320";
export const DEFAULT_OWNER_USERNAME = "IBUKUNHASBIGBALLS";

export function defaultSettings(): Settings {
  const owner = process.env.OWNER_USERNAME || DEFAULT_OWNER_USERNAME;
  return {
    botName: process.env.BOT_NAME || "Herald",
    disclosure: `🤖 I'm ${process.env.BOT_NAME || "Herald"}, an AI assistant posting on behalf of @${owner} — not @${owner} typing.`,
    ownerUsername: owner,
    ownerTelegramId: process.env.OWNER_TELEGRAM_ID || DEFAULT_OWNER_TG_ID,

    postingEnabled: true,
    postingIntervalMinutes: 360,
    jitterPercent: 35,
    maxPostsPerGroupPerDay: 3,
    globalDailyPostCap: 12,
    jokeRatio: 25,
    maxPostsPerTick: 2,

    repliesEnabled: true,
    replyCooldownSeconds: 20,
    maxRepliesPerGroupPerDay: 25,
    globalHourlyReplyCap: 40,
    replyDisclosure: "first_per_chat",

    timezone: "Africa/Lagos",
    quietStartHour: 0,
    quietEndHour: 7,

    // Off by default: adding the bot to a chat never starts posting by itself.
    // Every new chat lands in "pending" until the owner approves it (dashboard or bulk approve).
    autoEnableOwnerAddedGroups: false,
    autoDetectReplies: true,

    tone: "casual, friendly, a little witty and dry — like a sharp friend who actually uses the products",
    language: "auto",
    customInstructions: "",
    aiProvider: "auto",
    memorySize: 8,
  };
}

export type Group = {
  chat_id: string;
  title: string;
  username: string | null;
  type: string;
  enabled: boolean;
  replies_enabled: boolean;
  can_post: boolean;
  bot_is_admin: boolean;
  status: string; // active | restricted | removed | pending
  last_error: string | null;
  added_by: string | null;
  discovered_via: string | null;
  created_at: string;
  updated_at: string;
  last_post_at: string | null;
  last_reply_at: string | null;
  next_post_at: string | null;
  post_count: number;
  reply_count: number;
  notes: string | null;
};

export type Project = {
  id: number;
  name: string;
  tagline: string;
  url: string;
  bot_username: string;
  description: string;
  features: string;
  cta: string;
  keywords: string;
  notes: string;
  enabled: boolean;
  weight: number;
  last_promoted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Activity = {
  id: number;
  created_at: string;
  kind: string; // promo | joke | reply | manual | system
  chat_id: string | null;
  chat_title: string | null;
  project_id: number | null;
  project_name: string | null;
  content: string;
  status: string; // sent | failed | skipped | dry
  provider: string | null;
  triggered_by: string | null;
  meta: Record<string, unknown>;
};

export const SEED_PROJECTS: Array<Partial<Project>> = [
  {
    name: "Voicefy",
    tagline: "Zero-shot voice cloning + text-to-speech studio",
    url: "https://voicefy-nine.vercel.app",
    bot_username: "voicefy_Bot",
    description:
      "Voicefy is a voice cloning and text-to-speech studio. Clone any voice from a short sample, then turn text into natural speech as an MP3 or a Telegram voice note. It works on the website and straight inside Telegram.",
    features:
      "zero-shot voice cloning from a voice note or audio file; expressive text-to-speech; public voice library + personal voice library; voice search; Telegram bot @voicefy_Bot that turns any message into speech; generation history",
    cta: "Try it at https://voicefy-nine.vercel.app or message @voicefy_Bot on Telegram",
    keywords: "voice, tts, text to speech, voice clone, cloning, audio, mp3, voice note, narration, vtuber, podcast",
  },
  {
    name: "TeleBot Creator",
    tagline: "Turn a plain-English idea into a running Telegram bot",
    url: "https://telebot-creator.vercel.app",
    bot_username: "Telebot_officialBot",
    description:
      "TeleBot Creator takes a plain-English description and generates a real Node.js Telegram bot, installs dependencies, runs it, and gives you a file manager, live terminal and AI debugging assistant to maintain it. No coding needed.",
    features:
      "generate real Node.js bot source from an idea; live runner with logs; browser file manager; live terminal; AI assistant that reads files + logs and proposes applyable patches; built-in commands like weather, notes, reminders, polls, FAQ and AI chat; credits system",
    cta: "Build one at https://telebot-creator.vercel.app or chat with @Telebot_officialBot",
    keywords: "telegram bot, bot builder, no code, coding, nodejs, automate, bot creation, ai bot",
  },
];
