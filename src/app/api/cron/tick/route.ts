import { NextResponse } from "next/server";
import { runTick } from "@/lib/core";

export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const h = req.headers.get("authorization") || "";
  if (h === `Bearer ${secret}`) return true;
  const key = new URL(req.url).searchParams.get("key");
  return key === secret;
}

async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not configured on the server" },
      { status: 503 },
    );
  }
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const backend = (process.env.BOT_BACKEND_URL || "").replace(/\/+$/, "");
  if (backend) {
    // Forward to the Render backend. Its /api/cron/tick also runs the tick, and this
    // keeps the free Render instance awake when Vercel Cron fires once a day.
    try {
      const res = await fetch(`${backend}/api/cron/tick?key=${encodeURIComponent(secret)}`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(55_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        return NextResponse.json(
          { ok: false, via: "render", error: (data && (data.error as string)) || `Render backend returned HTTP ${res.status}` },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, via: "render", result: data.result });
    } catch (e) {
      return NextResponse.json(
        { ok: false, via: "render", error: `Render backend unreachable: ${e instanceof Error ? e.message : String(e)}` },
        { status: 502 },
      );
    }
  }

  try {
    const result = await runTick({ trigger: "cron" });
    return NextResponse.json({ ok: true, via: "vercel", result });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
