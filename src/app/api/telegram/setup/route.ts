import { NextResponse } from "next/server";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { getSettings } from "@/lib/store";
import { configureBotProfile, getMe, getWebhookInfo, setWebhook } from "@/lib/telegram";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    return jsonError("TELEGRAM_BOT_TOKEN is not set on the server yet.");
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || secret.length < 16) {
    return jsonError("TELEGRAM_WEBHOOK_SECRET is missing or shorter than 16 characters.");
  }

  let body: { baseUrl?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* ignore */
  }
  // Bot backend lives on Render when BOT_BACKEND_URL is set; the webhook points there.
  let baseUrl = (
    body.baseUrl ||
    process.env.BOT_BACKEND_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    new URL(req.url).origin
  ).replace(/\/+$/, "");
  if (!/^https:\/\//i.test(baseUrl)) {
    return jsonError("Webhook URL must be https:// (Telegram requirement). Deploy to Vercel first.");
  }
  if (/localhost|127\.0\.0\.1/i.test(baseUrl)) {
    return jsonError("Telegram can't reach localhost. Use the deployed https URL.");
  }

  try {
    const me = await getMe(true);
    if (!me) return jsonError("Telegram rejected the bot token (getMe failed).", 502);
    const settings = await getSettings();
    await setWebhook(baseUrl, secret);
    const profileErrors: string[] = [];
    await configureBotProfile({
      botName: settings.botName,
      ownerUsername: settings.ownerUsername,
      botUsername: me.username,
    }).catch((e) => {
      profileErrors.push(e instanceof Error ? e.message : String(e));
    });
    const webhook = await getWebhookInfo();
    return NextResponse.json({
      ok: true,
      baseUrl,
      bot: { username: me.username, name: me.first_name },
      webhook,
      profileErrors,
    });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : String(e), 502);
  }
}
