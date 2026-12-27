export async function api<T = unknown>(
  path: string,
  opts: { method?: string; json?: unknown } = {},
): Promise<T> {
  const method = opts.method || (opts.json !== undefined ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    headers: opts.json !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
    cache: "no-store",
  });
  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not json */
  }
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    window.location.href = "/login";
    throw new Error("Session expired — log in again.");
  }
  if (!res.ok) {
    throw new Error(String((data && (data.error as string)) || `Request failed (${res.status})`));
  }
  return data as T;
}

export function fmtRel(iso?: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diff = Date.now() - t;
  const future = diff < 0;
  const s = Math.abs(diff) / 1000;
  let out: string;
  if (s < 45) out = "just now";
  else if (s < 3600) out = `${Math.round(s / 60)}m`;
  else if (s < 86400) out = `${Math.round(s / 3600)}h`;
  else out = `${Math.round(s / 86400)}d`;
  if (out === "just now") return out;
  return future ? `in ${out}` : `${out} ago`;
}

export function fmtWhen(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export const KIND_LABEL: Record<string, string> = {
  promo: "promo",
  joke: "joke",
  reply: "reply",
  manual: "manual",
  system: "system",
};

export const KIND_TONE: Record<string, string> = {
  promo: "ok",
  joke: "violet",
  reply: "info",
  manual: "warn",
  system: "muted",
};

// A webhook delivery error that Telegram still reports. Telegram never clears
// last_error_message on its own, so treat an old error as stale (resolved) once
// nothing is queued and no new failure arrived in the last 10 minutes.
export function webhookErrorFresh(w: { pending: number | null; lastErrorAt?: string | null }): boolean {
  if ((w.pending ?? 0) > 0) return true;
  if (!w.lastErrorAt) return true;
  const t = Date.parse(w.lastErrorAt);
  if (Number.isNaN(t)) return true;
  return Date.now() - t < 10 * 60 * 1000;
}

export function statusTone(status: string): string {
  switch (status) {
    case "sent":
      return "ok";
    case "dry":
      return "info";
    case "failed":
      return "bad";
    default:
      return "muted";
  }
}
