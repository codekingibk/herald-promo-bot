import { NextResponse } from "next/server";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { getSettings, saveSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  if (!(await isAuthed())) return unauthorized();
  return NextResponse.json({ settings: await getSettings() });
}

function clampInt(v: unknown, min: number, max: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export async function PATCH(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON");
  }
  const patch: Partial<Settings> = {};

  const str = (key: keyof Settings, max: number, transform?: (s: string) => string) => {
    if (typeof body[key] === "string") {
      let v = body[key].trim().slice(0, max);
      if (transform) v = transform(v);
      (patch as Record<string, unknown>)[key] = v;
    }
  };
  const bool = (key: keyof Settings) => {
    if (typeof body[key] === "boolean") (patch as Record<string, unknown>)[key] = body[key];
  };
  const int = (key: keyof Settings, min: number, max: number) => {
    const v = clampInt(body[key], min, max);
    if (v !== undefined) (patch as Record<string, unknown>)[key] = v;
  };

  str("botName", 40);
  str("disclosure", 400);
  str("ownerUsername", 64, (s) => s.replace(/^@/, ""));
  str("ownerTelegramId", 32, (s) => s.replace(/[^0-9]/g, ""));
  str("tone", 300);
  str("language", 40);
  str("customInstructions", 1500);

  if (typeof body.timezone === "string" && body.timezone.trim()) {
    const tz = body.timezone.trim();
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: tz }).format(new Date());
      patch.timezone = tz;
    } catch {
      return jsonError("Unknown timezone. Use an IANA name like Africa/Lagos.");
    }
  }

  bool("postingEnabled");
  int("postingIntervalMinutes", 5, 10080);
  int("jitterPercent", 0, 90);
  int("maxPostsPerGroupPerDay", 1, 20);
  int("globalDailyPostCap", 1, 100);
  int("jokeRatio", 0, 100);
  int("maxPostsPerTick", 1, 5);

  bool("repliesEnabled");
  int("replyCooldownSeconds", 0, 3600);
  int("maxRepliesPerGroupPerDay", 1, 200);
  int("globalHourlyReplyCap", 1, 500);
  bool("autoEnableOwnerAddedGroups");
  bool("autoDetectReplies");
  int("memorySize", 0, 30);

  if (["always", "first_per_chat", "when_asked"].includes(String(body.replyDisclosure))) {
    patch.replyDisclosure = body.replyDisclosure as Settings["replyDisclosure"];
  }
  if (["auto", "qasim", "pollinations", "groq", "gemini"].includes(String(body.aiProvider))) {
    patch.aiProvider = body.aiProvider as Settings["aiProvider"];
  }
  for (const key of ["quietStartHour", "quietEndHour"] as const) {
    if (body[key] === null || body[key] === "") {
      patch[key] = null;
    } else {
      const v = clampInt(body[key], 0, 23);
      if (v !== undefined) patch[key] = v;
    }
  }

  const settings = await saveSettings(patch);
  return NextResponse.json({ settings });
}
