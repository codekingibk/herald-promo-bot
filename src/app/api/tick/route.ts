import { NextResponse } from "next/server";
import { isAuthed, unauthorized } from "@/lib/auth";
import { runTick } from "@/lib/core";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: { force?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    /* ignore */
  }

  const backend = (process.env.BOT_BACKEND_URL || "").replace(/\/+$/, "");
  if (backend) {
    // The bot backend runs on Render; the Vercel dashboard just triggers it.
    try {
      const res = await fetch(`${backend}/api/tick`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.CRON_SECRET || ""}`,
        },
        body: JSON.stringify({ force: Boolean(body.force) }),
        cache: "no-store",
        signal: AbortSignal.timeout(55_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        return NextResponse.json(
          { error: (data && (data.error as string)) || `Render backend returned HTTP ${res.status}` },
          { status: 502 },
        );
      }
      return NextResponse.json({ result: data.result, via: "render" });
    } catch (e) {
      return NextResponse.json(
        {
          error: `Render backend unreachable: ${e instanceof Error ? e.message : String(e)}`,
        },
        { status: 502 },
      );
    }
  }

  try {
    const result = await runTick({ trigger: "dashboard", force: Boolean(body.force) });
    return NextResponse.json({ result, via: "vercel" });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
