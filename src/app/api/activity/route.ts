import { NextResponse } from "next/server";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { q } from "@/lib/db";
import { listActivity } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  const url = new URL(req.url);
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 120));
  const kind = url.searchParams.get("kind") || undefined;
  const status = url.searchParams.get("status") || undefined;
  const chatId = url.searchParams.get("chatId") || undefined;
  const activity = await listActivity({ limit, kind, status, chatId });
  return NextResponse.json({ activity });
}

export async function DELETE(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: { scope?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* ignore */
  }
  if (body.scope === "failed") {
    await q("delete from herald_activity where status = 'failed'");
  } else if (body.scope === "all") {
    await q("delete from herald_activity");
  } else {
    return jsonError("scope must be 'failed' or 'all'");
  }
  return NextResponse.json({ ok: true });
}
