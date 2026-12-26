import { NextResponse } from "next/server";
import { AiError, generate } from "@/lib/ai";
import { isAuthed, unauthorized } from "@/lib/auth";
import { getSettings } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST() {
  if (!(await isAuthed())) return unauthorized();
  const settings = await getSettings();
  const started = Date.now();
  try {
    const res = await generate(
      [
        { role: "system", content: "You are a connection test. Reply with exactly one word: pong" },
        { role: "user", content: "ping" },
      ],
      { provider: settings.aiProvider, temperature: 0, maxTokens: 12 },
    );
    return NextResponse.json({
      ok: true,
      provider: res.provider,
      text: res.text,
      ms: Date.now() - started,
    });
  } catch (e) {
    const errors = e instanceof AiError ? e.errors : [e instanceof Error ? e.message : String(e)];
    return NextResponse.json({ ok: false, errors, ms: Date.now() - started }, { status: 502 });
  }
}
