// One-shot Telegram bot setup from the command line (same thing the dashboard's
// "Connect / update webhook" button does).
//
// Usage: node scripts/telegram-setup.mjs https://your-deployment.vercel.app
// Reads TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, OWNER_USERNAME from .env.local / .env / env.
import fs from "node:fs";
import path from "node:path";

for (const file of [".env.local", ".env"]) {
  const p = path.resolve(process.cwd(), file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const owner = (process.env.OWNER_USERNAME || "IBUKUNHASBIGBALLS").replace(/^@/, "");
const ownerId = process.env.OWNER_TELEGRAM_ID || "7793926320";
const base = (process.argv[2] || process.env.BOT_BACKEND_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "");

if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is missing");
  process.exit(1);
}
if (!secret || secret.length < 16) {
  console.error("TELEGRAM_WEBHOOK_SECRET must be set and at least 16 characters");
  process.exit(1);
}
if (!/^https:\/\//.test(base)) {
  console.error("Pass your https deployment URL: node scripts/telegram-setup.mjs https://your-app.vercel.app");
  process.exit(1);
}

async function call(method, params = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.error_code} ${data.description}`);
  return data.result;
}

try {
  const me = await call("getMe");
  await call("setWebhook", {
    url: `${base}/api/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "channel_post", "my_chat_member"],
    drop_pending_updates: true,
  });
  await call("setMyDescription", {
    description: `I'm an AI assistant for @${owner}. I post updates from @${owner}'s projects and answer your questions when you tag me. Powered by AI — I'm a bot, not @${owner}.`,
  });
  await call("setMyShortDescription", {
    description: `AI assistant for @${owner} — project updates, jokes and answers when tagged.`,
  });
  await call("setMyCommands", {
    commands: [
      { command: "projects", description: "See what I'm posting about" },
      { command: "help", description: "What I do and how to use me" },
    ],
  });
  await call("setMyCommands", {
    commands: [
      { command: "status", description: "Bot status" },
      { command: "pause", description: "Pause auto-posting" },
      { command: "resume", description: "Resume auto-posting" },
      { command: "post", description: "Post a promo now" },
      { command: "tick", description: "Run the scheduler now" },
    ],
    scope: { type: "chat", chat_id: Number(ownerId) },
  });
  const info = await call("getWebhookInfo");
  console.log(`Connected @${me.username} (${me.id})`);
  console.log(`Webhook: ${info.url} (pending: ${info.pending_update_count})`);
} catch (e) {
  console.error("setup failed:", e.message);
  process.exit(1);
}
