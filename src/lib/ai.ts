import type { Group, Project, Settings } from "./types";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type AiResult = { text: string; provider: string };

export class AiError extends Error {
  errors: string[];
  constructor(errors: string[]) {
    super(errors.join(" | "));
    this.errors = errors;
  }
}

const TIMEOUT_MS = 28_000;

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${raw.slice(0, 240)}`);
  }
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error(`non-JSON response: ${raw.slice(0, 160)}`);
  }
}

type OpenAiChoice = { message?: { content?: string | null } };

function parseOpenAi(data: Record<string, unknown>): string {
  const choices = data.choices as OpenAiChoice[] | undefined;
  const text = choices?.[0]?.message?.content;
  if (!text || typeof text !== "string") throw new Error("empty completion");
  return text;
}

async function callGroq(messages: ChatMessage[], temperature: number, maxTokens: number): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY not set");
  const order = Array.from(
    new Set([process.env.GROQ_MODEL, "llama-3.3-70b-versatile", "openai/gpt-oss-120b"].filter(Boolean)),
  ) as string[];
  let lastErr: unknown;
  for (const model of order) {
    try {
      const data = await postJson(
        "https://api.groq.com/openai/v1/chat/completions",
        { model, messages, temperature, max_tokens: maxTokens },
        { authorization: `Bearer ${key}` },
      );
      return parseOpenAi(data);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function callGemini(messages: ChatMessage[], temperature: number, maxTokens: number): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY not set");
  const models = Array.from(
    new Set([process.env.GEMINI_MODEL || "gemini-2.5-flash", "gemini-2.0-flash"]),
  ) as string[];
  const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  let lastErr: unknown;
  for (const model of models) {
    try {
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          system_instruction: sys ? { parts: [{ text: sys }] } : undefined,
          contents,
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        },
      );
      const cands = data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
      const text = (cands?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (!text) throw new Error("empty completion");
      return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function callPollinations(messages: ChatMessage[], temperature: number, maxTokens: number): Promise<string> {
  const headers: Record<string, string> = {};
  // Optional key removes the anonymous "1 reply / 45 s" limit (https://enter.pollinations.ai)
  if (process.env.POLLINATIONS_API_KEY) headers.authorization = `Bearer ${process.env.POLLINATIONS_API_KEY}`;
  const data = await postJson(
    "https://text.pollinations.ai/openai",
    {
      model: process.env.POLLINATIONS_MODEL || "openai",
      messages,
      temperature,
      max_tokens: maxTokens,
    },
    headers,
  );
  return parseOpenAi(data);
}

type QasimResponse = {
  success?: boolean;
  error?: string;
  data?: { response?: string; result?: string; text?: string; message?: string };
};

type QasimRoute = { path: string; param: "text" | "prompt" };

/**
 * QasimDev free routes, tried in order. Their models are weaker than Groq/Gemini on long
 * prompts, so qasim gets a compact prompt (buildQasim* below). /api/gemini/flash truncates
 * long prompts to a single token, so it is not used; /api/gemini/chat is stateless with no
 * sessionId and returns full text when its upstream key is not rate-limited.
 */
function qasimRoutes(): QasimRoute[] {
  const custom = (process.env.QASIM_PATH || "").trim();
  if (custom) return [{ path: custom, param: custom.includes("/gemini/") ? "prompt" : "text" }];
  return [
    { path: "/api/openrouter/chat", param: "text" },
    { path: "/api/kimi/ai", param: "text" },
    { path: "/api/gemini/chat", param: "prompt" },
  ];
}

function qasimFallbackPrompt(messages: ChatMessage[]): string {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const convo = messages
    .filter((m) => m.role !== "system")
    .map((m) => (m.role === "assistant" ? `Assistant: ${m.content}` : `User: ${m.content}`))
    .join("\n\n");
  const user = `${convo}\n\nReply with only the final answer text.`;
  const max = 1400;
  if (system.length + user.length + 2 <= max) return system ? `${system}\n\n${user}` : user;
  return `${system.slice(0, Math.max(300, max - user.length - 2))}\n\n${user}`;
}

async function callQasim(prompt: string): Promise<string> {
  const base = (process.env.QASIM_BASE_URL || "https://api.qasimdev.dpdns.org").replace(/\/+$/, "");
  const key = process.env.QASIM_API_KEY || "qasim-dev";
  const errors: string[] = [];
  for (const route of qasimRoutes()) {
    try {
      const url = `${base}${route.path}?apiKey=${encodeURIComponent(key)}&${route.param}=${encodeURIComponent(prompt)}`;
      const res = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      const raw = await res.text();
      let data: QasimResponse | null = null;
      try {
        data = JSON.parse(raw) as QasimResponse;
      } catch {
        /* handled below */
      }
      if (!res.ok || !data || data.success === false) {
        throw new Error(`HTTP ${res.status}: ${(data?.error || raw).slice(0, 160)}`);
      }
      const text = data.data?.response ?? data.data?.result ?? data.data?.text ?? data.data?.message;
      if (!text || typeof text !== "string" || text.trim().length < 2) throw new Error("empty completion");
      return text;
    } catch (e) {
      errors.push(`${route.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(errors.join(" | ") || "all QasimDev routes failed");
}

export type GenerateOpts = {
  provider?: Settings["aiProvider"];
  temperature?: number;
  maxTokens?: number;
  /** Compact plain-text prompt for QasimDev's small free models (keeps prompts ~1k chars). */
  compact?: string;
};

/**
 * Free AI chain. Order depends on settings.aiProvider:
 *  - auto: qasim (free, no signup) -> groq (if key) -> gemini (if key) -> pollinations
 *  - qasim / groq / gemini: that one first, then pollinations
 *  - pollinations: Pollinations only
 */
export async function generate(messages: ChatMessage[], opts: GenerateOpts = {}): Promise<AiResult> {
  const pref = opts.provider || "auto";
  const temperature = opts.temperature ?? 0.85;
  const maxTokens = opts.maxTokens ?? 600;
  const chain: Array<{ name: string; run: () => Promise<string> }> = [];
  const qasim = { name: "qasim", run: () => callQasim(opts.compact || qasimFallbackPrompt(messages)) };
  const groq = { name: "groq", run: () => callGroq(messages, temperature, maxTokens) };
  const gemini = { name: "gemini", run: () => callGemini(messages, temperature, maxTokens) };
  const poll = { name: "pollinations", run: () => callPollinations(messages, temperature, maxTokens) };

  if (pref === "qasim") chain.push(qasim);
  else if (pref === "groq") chain.push(groq);
  else if (pref === "gemini") chain.push(gemini);
  else if (pref === "pollinations") chain.push(poll);
  else {
    chain.push(qasim);
    if (process.env.GROQ_API_KEY) chain.push(groq);
    if (process.env.GEMINI_API_KEY) chain.push(gemini);
    chain.push(poll);
  }
  if (pref === "qasim" || pref === "groq" || pref === "gemini") chain.push(poll);

  const errors: string[] = [];
  for (const p of chain) {
    try {
      const text = cleanText(await p.run());
      if (text) return { text, provider: p.name };
      errors.push(`${p.name}: empty`);
    } catch (e) {
      errors.push(`${p.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new AiError(errors);
}

/* ------------------------------ cleaning ----------------------------- */

export function cleanText(input: string): string {
  let t = (input || "").trim();
  // strip code fences
  t = t.replace(/^```[a-z]*\s*/i, "").replace(/```$/i, "").trim();
  // strip common label prefixes
  t = t.replace(/^(post|reply|message|tweet|joke|promo|answer|output)\s*:\s*/i, "").trim();
  // strip wrapping quotes if the whole text is quoted
  if (t.length > 2 && /^["“”'].*["“”']$/s.test(t)) {
    t = t.slice(1, -1).trim();
  }
  // normalize whitespace but keep line breaks
  t = t
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return t;
}

export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const min = Math.floor(max * 0.55);
  // prefer ending on a sentence boundary so links/sentences aren't chopped mid-way
  let best = -1;
  for (const ch of [".", "!", "?", "\n"]) {
    const i = cut.lastIndexOf(ch);
    if (i > best) best = i;
  }
  if (best >= min) return cut.slice(0, best + 1).trim();
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > min ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–—\s]+$/, "") + "…";
}

/* ------------------------------ prompts ------------------------------ */

function projectBlock(p: Project): string {
  return [
    `PROJECT: ${p.name}`,
    p.tagline ? `Tagline: ${p.tagline}` : "",
    p.url ? `Website: ${p.url}` : "",
    p.bot_username ? `Telegram bot: @${p.bot_username.replace(/^@/, "")}` : "",
    p.description ? `What it is: ${p.description}` : "",
    p.features ? `Real features: ${p.features}` : "",
    p.cta ? `Preferred call to action: ${p.cta}` : "",
    p.keywords ? `Topics it fits: ${p.keywords}` : "",
    p.notes ? `Angle notes: ${p.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function persona(settings: Settings): string {
  return `You are ${settings.botName}, an AI community assistant on Telegram. You post and answer on behalf of @${settings.ownerUsername}, the maker of the projects below. You are the one writing — never pretend to be @${settings.ownerUsername} or a human. If someone asks whether you are a bot or AI, say plainly that you are ${settings.botName}, an AI assistant for @${settings.ownerUsername}.`;
}

function styleBlock(settings: Settings): string {
  return [
    `Tone: ${settings.tone}.`,
    `Language: ${settings.language === "auto" ? "reply in the same language the chat is using" : settings.language}.`,
    "Plain text only: no markdown headings, no bullet lists, no hashtags, at most 1-2 emoji.",
    "Never invent pricing, user counts, launch dates, discounts, partnerships or features that are not in the project details. If you do not know something, say you are not sure and point to the website or bot.",
    "Never tag random users. Never write 'as an AI language model'. Never write the disclosure footer — it is appended automatically.",
    settings.customInstructions ? `Extra instructions from the owner: ${settings.customInstructions}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildPromoMessages(args: {
  settings: Settings;
  project: Project;
  allProjects: Project[];
  recent: string[];
  variant?: string;
}): ChatMessage[] {
  const { settings, project, allProjects, recent } = args;
  const others = allProjects
    .filter((p) => p.enabled && p.id !== project.id)
    .map((p) => `- ${p.name}: ${p.tagline} (${p.url})`)
    .join("\n");
  const system = [
    persona(settings),
    "",
    "Task: write ONE short Telegram post for a group chat promoting the project below. The post is sent as-is; the AI disclosure footer is appended automatically by the system, so do NOT write a disclosure, signature or sign-off.",
    "",
    projectBlock(project),
    others ? `\nOther projects by the same maker (mention ONLY if it fits naturally, usually don't):\n${others}` : "",
    "",
    "Rules for the post:",
    "- 1 to 4 short lines, under 480 characters total.",
    "- Sound like a real person sharing something genuinely useful — lead with the problem, a use case, or a fresh angle. Never open with 'Check out', 'Hey everyone', 'Are you tired of', or 'Introducing'.",
    "- Name the project once and include its real link once (or its Telegram bot handle if given).",
    "- One clear reason to try it, grounded in the real features above. No hype words like 'revolutionary', 'game-changing', 'unleash', 'supercharge'.",
    "- No question-bait, no emoji spam, no hashtags.",
    args.variant ? `- Angle for this post: ${args.variant}` : "",
    styleBlock(settings),
    recent.length
      ? `\nYou already posted these recently — do NOT repeat their wording, opener or structure:\n${recent.map((r) => `---\n${r}`).join("\n")}`
      : "",
    "\nOutput only the post text.",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: `Write the post for ${project.name} now.` },
  ];
}

export function buildJokeMessages(args: { settings: Settings; recent: string[] }): ChatMessage[] {
  const { settings, recent } = args;
  const system = [
    persona(settings),
    "",
    "Task: write ONE short original joke or meme-style caption for a Telegram group chat. No promotion, no links, no product mention. It is a casual post from the AI bot in the group.",
    "",
    "Rules:",
    "- Under 280 characters, 1 to 3 lines.",
    "- Topics that land: AI, bots, developers, building side projects, indie hackers, Telegram, voice notes, procrastination, code failing at the worst time.",
    "- Witty and specific beats generic. A meme caption format like 'me: ... / also me: ...' or 'nobody: ...' works — mix it up.",
    "- Keep it clean: no slurs, no sexual content, no politics, no mean jokes about people or groups.",
    "- No emoji spam (max 1), no hashtags.",
    styleBlock(settings),
    recent.length
      ? `\nDo NOT reuse these recent jokes/posts:\n${recent.map((r) => `---\n${r}`).join("\n")}`
      : "",
    "\nOutput only the joke text.",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: "Write the joke now." },
  ];
}

export type ContextLine = { u: string; t: string };

export function buildReplyMessages(args: {
  settings: Settings;
  projects: Project[];
  group: Pick<Group, "title" | "type"> | null;
  context: ContextLine[];
  user: string;
  question: string;
  repliedTo?: string;
  chatKind: "group" | "private";
}): ChatMessage[] {
  const { settings, projects, group, context, user, question, repliedTo, chatKind } = args;
  const lowerQ = question.toLowerCase();
  const relevant = projects.filter(
    (p) =>
      p.enabled &&
      ((p.keywords || "")
        .toLowerCase()
        .split(/[,;]/)
        .map((k) => k.trim())
        .filter(Boolean)
        .some((k) => lowerQ.includes(k)) ||
        lowerQ.includes(p.name.toLowerCase()) ||
        (p.bot_username && lowerQ.includes(p.bot_username.toLowerCase()))),
  );
  const listed = relevant.length ? relevant : projects.filter((p) => p.enabled);
  const projectText = listed.map(projectBlock).join("\n\n");
  const system = [
    persona(settings),
    "",
    chatKind === "group"
      ? `You were just tagged in a Telegram group${group?.title ? ` called "${group.title}"` : ""} by ${user}. Reply to them directly.`
      : `Someone is talking to you in a private Telegram chat. Reply to them.`,
    "",
    "Projects you know about (only these facts are true):",
    projectText || "(no projects configured)",
    "",
    "Rules for the reply:",
    "- Answer the actual question first, in 1 to 3 sentences, under 350 characters. Be genuinely useful.",
    "- If a project from the list is relevant, mention it naturally with its link or bot handle once. If nothing is relevant, just help — do not force a pitch.",
    "- If they ask about something you don't know (pricing, limits, roadmap), say you're not sure and point them to the website or bot. Never guess numbers.",
    "- If they ask who made you or who you work for, say you're an AI assistant posting for @" + settings.ownerUsername + ".",
    "- Do not address the group at large, do not greet, do not sign off with the owner's name. Do not write the AI disclosure line — it is appended automatically when needed.",
    styleBlock(settings),
    "\nOutput only the reply text.",
  ]
    .filter(Boolean)
    .join("\n");

  const transcript = context
    .slice(-10)
    .map((c) => `${c.u}: ${c.t}`)
    .join("\n");
  const userMsg = [
    transcript ? `Recent chat:\n${transcript}\n` : "",
    repliedTo ? `(The message being replied to, from the bot: "${repliedTo}")` : "",
    `${user} just wrote: ${question || "(tagged you without any text)"}`,
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: userMsg },
  ];
}

export function buildCustomMessages(args: {
  settings: Settings;
  hint: string;
  projects: Project[];
}): ChatMessage[] {
  const { settings, hint, projects } = args;
  const system = [
    persona(settings),
    "",
    "Task: write one short Telegram post for a group chat, following the owner's brief below. The AI disclosure footer is appended automatically — do not write it yourself.",
    "",
    "Projects you know about (only these facts are true):",
    projects.filter((p) => p.enabled).map(projectBlock).join("\n\n") || "(none)",
    "",
    "Rules: 1 to 4 short lines, under 450 characters, plain text, no hashtags, at most 1-2 emoji, never invent facts.",
    styleBlock(settings),
    "\nOutput only the post text.",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: hint || "Write a short friendly post about what we're building." },
  ];
}

/* ------------------- compact prompts for QasimDev ------------------- */

function squash(s: string | null | undefined, max: number): string {
  const t = (s || "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function compactProjectLine(p: Project, descMax = 140, featMax = 110): string {
  const bits = [
    `${p.name}${p.tagline ? ` — ${squash(p.tagline, 90)}` : ""}`,
    p.url ? `site ${p.url}` : "",
    p.bot_username ? `Telegram @${p.bot_username.replace(/^@/, "")}` : "",
    p.description ? squash(p.description, descMax) : "",
    p.features ? `Features: ${squash(p.features, featMax)}` : "",
    p.cta ? `CTA: ${squash(p.cta, 80)}` : "",
  ].filter(Boolean);
  return `${bits.join(". ")}.`;
}

export function buildQasimPromoPrompt(args: {
  settings: Settings;
  project: Project;
  allProjects: Project[];
  recent: string[];
  variant?: string;
}): string {
  const { settings, project, allProjects, recent, variant } = args;
  const others = allProjects
    .filter((p) => p.enabled && p.id !== project.id)
    .slice(0, 2)
    .map((p) => `${p.name} (${squash(p.tagline, 50)})`)
    .join(", ");
  return [
    `You are ${settings.botName}, an AI assistant posting in a Telegram group for @${settings.ownerUsername}. Write ONE short original promo post: 1-4 short lines, under 480 characters, plain text, no hashtags, max 1-2 emoji. Sound like a real person sharing something genuinely useful: lead with a problem, use case or fresh angle, never open with "Check out", "Introducing" or "Hey everyone". No sign-off and never mention being an AI (a disclosure line is added automatically). Only use facts below; never invent pricing, dates, numbers or features.`,
    compactProjectLine(project, 150, 110),
    others ? `Other projects by the maker (mention only if natural): ${others}.` : "",
    variant ? `Angle: ${squash(variant, 120)}.` : "",
    recent.length ? `Do not repeat these recent posts: ${recent.slice(0, 3).map((r) => squash(r, 70)).join(" | ")}.` : "",
    "Output only the post text.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildQasimJokePrompt(args: { settings: Settings; recent: string[]; hint?: string }): string {
  const { settings, recent, hint } = args;
  return [
    `You are ${settings.botName}, an AI assistant in a Telegram group. Write ONE short original clean joke or meme-style caption: under 280 characters, 1-3 lines, max 1 emoji, no hashtags, no promotion or product mention. Topics that land: AI, bots, developers, building side projects, Telegram, procrastination, code failing at the worst time. Witty and specific beats generic. Keep it clean: no slurs, sexual content, politics or mean jokes about people.`,
    hint ? `Topic/angle: ${squash(hint, 120)}.` : "",
    recent.length ? `Do not reuse these recent jokes: ${recent.slice(0, 3).map((r) => squash(r, 60)).join(" | ")}.` : "",
    "Output only the joke text.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildQasimReplyPrompt(args: {
  settings: Settings;
  projects: Project[];
  group: Pick<Group, "title" | "type"> | null;
  context: ContextLine[];
  user: string;
  question: string;
  repliedTo?: string;
  chatKind: "group" | "private";
}): string {
  const { settings, projects, context, user, question, chatKind } = args;
  const lowerQ = question.toLowerCase();
  const relevant = projects.filter(
    (p) =>
      p.enabled &&
      ((p.keywords || "")
        .toLowerCase()
        .split(/[,;]/)
        .map((k) => k.trim())
        .filter(Boolean)
        .some((k) => lowerQ.includes(k)) ||
        lowerQ.includes(p.name.toLowerCase()) ||
        (p.bot_username && lowerQ.includes(p.bot_username.toLowerCase()))),
  );
  const listed = relevant.length ? relevant.slice(0, 2) : projects.filter((p) => p.enabled).slice(0, 2);
  const facts = listed.length ? listed.map((p) => compactProjectLine(p, 110, 65)).join(" ") : "(no projects configured)";
  const ctx = context
    .slice(-2)
    .map((c) => `${squash(c.u, 20)}: ${squash(c.t, 60)}`)
    .join(" / ");
  return [
    `You are ${settings.botName}, an AI assistant for @${settings.ownerUsername}. ${
      chatKind === "group"
        ? `Reply to ${squash(user, 30)} in a Telegram group.`
        : `Reply to ${squash(user, 30)} in a private Telegram chat.`
    } Answer the actual question first in 1-3 sentences, under 350 characters, plain text, no hashtags, no greeting or sign-off. Mention a project link or bot once only if relevant. Never invent pricing, limits, dates or features; if you are not sure, say so and point to the website or bot. Never claim to be human or @${settings.ownerUsername}.`,
    ctx ? `Recent chat: ${ctx}.` : "",
    `${user} asked: ${squash(question, 240) || "(tagged you without any text)"}`,
    `Facts (only these are true): ${facts}`,
    "Output only the reply text.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildQasimCustomPrompt(args: { settings: Settings; hint: string; projects: Project[] }): string {
  const { settings, hint, projects } = args;
  const facts = projects
    .filter((p) => p.enabled)
    .slice(0, 2)
    .map((p) => compactProjectLine(p, 110, 65))
    .join(" ");
  return [
    `You are ${settings.botName}, an AI assistant for @${settings.ownerUsername}. Write ONE short Telegram post: 1-4 lines, under 450 characters, plain text, no hashtags, max 1-2 emoji. Follow this brief: ${squash(hint || "a short friendly post about what we're building", 320)}. Never invent facts and do not add a sign-off or AI mention (a disclosure line is added automatically).`,
    facts ? `Facts (only these are true): ${facts}` : "",
    "Output only the post text.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function fallbackReply(settings: Settings, projects: Project[], question: string): string {
  const enabled = projects.filter((p) => p.enabled);
  const lower = question.toLowerCase();
  const hit = enabled.find(
    (p) => lower.includes(p.name.toLowerCase()) || (p.keywords || "").toLowerCase().split(/[,;]/).some((k) => k.trim() && lower.includes(k.trim())),
  );
  if (hit) {
    return `${hit.name} — ${hit.tagline}. ${hit.url || (hit.bot_username ? `Telegram: @${hit.bot_username}` : "")}`.trim();
  }
  if (!enabled.length) {
    return `I'm ${settings.botName}, an AI assistant for @${settings.ownerUsername}. My brain is taking a quick break — try again in a bit.`;
  }
  const lines = enabled.map((p) => `• ${p.name} — ${p.tagline}${p.url ? ` ${p.url}` : ""}`);
  return `I'm ${settings.botName}, an AI assistant for @${settings.ownerUsername}. Quick answer: I'm not sure on that one, but here's what we make:\n${lines.join("\n")}`;
}

export const FALLBACK_JOKES = [
  "My code doesn't have bugs. It just develops surprise features after midnight.",
  "me: I'll just add one small feature\nalso me, 4 hours later: why does the login button open the weather app",
  "Developers don't have a fear of commitment. They just haven't found a framework they won't rewrite in six months.",
  "The best time to write tests was three months ago. The second best time is right after something breaks in production.",
  "I told my bot to be more human. Now it leaves me on read for two days and calls it 'thinking'.",
];

export const FALLBACK_POSTS: Array<{ name: string; text: (p: Project) => string }> = [
  {
    name: "problem-first",
    text: (p) => `${p.tagline}.\n\nThat's ${p.name}. ${p.url}${p.bot_username ? ` — or just message @${p.bot_username.replace(/^@/, "")} on Telegram.` : ""}`,
  },
];
