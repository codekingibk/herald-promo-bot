import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const COOKIE_NAME = "herald_session";
const TTL_SECONDS = 7 * 86400;

function secret(): string {
  return process.env.SESSION_SECRET || process.env.DASHBOARD_PASSWORD || "";
}

function sign(value: string): string {
  return crypto.createHmac("sha256", secret()).update(value).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function makeToken(ttlSeconds = TTL_SECONDS): string {
  const exp = Date.now() + ttlSeconds * 1000;
  return `${exp}.${sign(String(exp))}`;
}

export function verifyToken(token: string | undefined | null): boolean {
  if (!token || !secret()) return false;
  const [expStr, sig] = token.split(".");
  if (!expStr || !sig) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  return safeEqual(sig, sign(expStr));
}

export function checkPassword(input: string): boolean {
  const pw = process.env.DASHBOARD_PASSWORD;
  if (!pw || !input) return false;
  const a = crypto.createHash("sha256").update(input).digest("hex");
  const b = crypto.createHash("sha256").update(pw).digest("hex");
  return safeEqual(a, b);
}

export async function isAuthed(): Promise<boolean> {
  if (!process.env.DASHBOARD_PASSWORD) return false;
  try {
    const store = await cookies();
    return verifyToken(store.get(COOKIE_NAME)?.value);
  } catch {
    return false;
  }
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}
