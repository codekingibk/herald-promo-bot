import { NextResponse } from "next/server";
import { handleUpdate, type TgUpdate } from "@/lib/core";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "webhook secret not configured" }, { status: 503 });
  }
  const got = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (got !== secret) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 401 });
  }
  let update: TgUpdate;
  try {
    update = (await req.json()) as TgUpdate;
  } catch {
    return NextResponse.json({ ok: true, note: "bad json" });
  }
  let note = "ok";
  try {
    note = await handleUpdate(update);
  } catch (e) {
    console.error("[herald:webhook]", e);
    note = "error";
  }
  return NextResponse.json({ ok: true, note });
}

export async function GET() {
  return NextResponse.json({ ok: false, error: "POST only" }, { status: 405 });
}
