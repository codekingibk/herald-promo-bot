/**
 * Render backend for Herald.
 *
 * Vercel hosts the Next.js dashboard; this small Node server hosts the parts that need
 * to stay online: the Telegram webhook, the posting scheduler, and the cron endpoint.
 * Both sides share the same Postgres database (herald_* tables).
 *
 * Routes:
 *   GET  /health | /                -> status JSON (used by Render health check + uptime pings)
 *   POST /api/telegram/webhook      -> Telegram updates (also /telegram/webhook)
 *   POST /api/tick                  -> manual tick from the dashboard (Bearer CRON_SECRET)
 *   GET|POST /api/cron/tick         -> scheduler tick (Bearer CRON_SECRET or ?key=CRON_SECRET)
 */
import http from "node:http";
import { handleUpdate, runTick, type TgUpdate } from "./lib/core";
import { ensureSchema } from "./lib/db";
import { getMe, getWebhookInfo } from "./lib/telegram";

const PORT = Number(process.env.PORT || 10000);
const HOST = process.env.HOST || "0.0.0.0";
const TICK_INTERVAL_MS = Math.max(60_000, Number(process.env.TICK_INTERVAL_MS || 5 * 60_000));
const INITIAL_TICK_DELAY_MS = Math.max(5_000, Number(process.env.INITIAL_TICK_DELAY_MS || 20_000));
const MAX_BODY_BYTES = 1024 * 1024;

const startedAt = Date.now();
let lastTick: { at: string; via: string; skipped: string | null; posted: number; notes: string[] } | null = null;
let tickRunning = false;

function json(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function isCronAuthorized(req: http.IncomingMessage, url: URL): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = String(req.headers.authorization || "");
  if (auth === `Bearer ${secret}`) return true;
  const header = String(req.headers["x-cron-secret"] || "");
  if (header === secret) return true;
  return url.searchParams.get("key") === secret;
}

async function doTick(via: string, force = false): Promise<{ ok: boolean; result?: unknown; error?: string; skipped?: string }> {
  if (tickRunning) return { ok: true, skipped: "another tick is already running on this instance" };
  tickRunning = true;
  try {
    const result = await runTick({ trigger: via, force });
    lastTick = {
      at: result.ranAt,
      via,
      skipped: result.skipped,
      posted: result.posted.length,
      notes: result.notes,
    };
    console.log(`[herald:server] tick via=${via} skipped=${result.skipped || "-"} posted=${result.posted.length} due=${result.due}`);
    return { ok: true, result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[herald:server] tick failed:", msg);
    return { ok: false, error: msg };
  } finally {
    tickRunning = false;
  }
}

async function handleWebhook(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return json(res, 503, { ok: false, error: "webhook secret not configured" });
  const got = String(req.headers["x-telegram-bot-api-secret-token"] || "");
  if (got !== secret) return json(res, 401, { ok: false, error: "forbidden" });

  let update: TgUpdate;
  try {
    update = JSON.parse(await readBody(req)) as TgUpdate;
  } catch {
    return json(res, 200, { ok: true, note: "bad json" });
  }

  if (url.searchParams.get("sync") === "1") {
    // Debugging / local testing: wait for processing and return the outcome note.
    let note = "ok";
    try {
      note = await handleUpdate(update);
    } catch (e) {
      console.error("[herald:webhook]", e);
      note = "error";
    }
    return json(res, 200, { ok: true, note });
  }

  // Ack immediately (Telegram wants a fast 2xx), process in the background. Dedupe in
  // handleUpdate (herald_state upd:<id>) makes Telegram retries safe.
  json(res, 200, { ok: true });
  setImmediate(() => {
    handleUpdate(update)
      .then((note) => {
        if (note !== "ignored") console.log(`[herald:webhook] update ${update.update_id}: ${note}`);
      })
      .catch((e) => console.error("[herald:webhook] handler error:", e));
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = (req.method || "GET").toUpperCase();

  const run = async () => {
    if (method === "GET" && (path === "/" || path === "/health")) {
      const me = await getMe().catch(() => null);
      return json(res, 200, {
        ok: true,
        service: "herald-backend",
        bot: me ? { username: me.username || null, name: me.first_name || null } : null,
        webhook: await getWebhookInfo().catch(() => null),
        database: Boolean(process.env.DATABASE_URL),
        tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
        dryRun: process.env.TELEGRAM_DRY_RUN === "1" || process.env.TELEGRAM_DRY_RUN === "true",
        ai: {
          qasim: Boolean(process.env.QASIM_API_KEY || true),
          groq: Boolean(process.env.GROQ_API_KEY),
          gemini: Boolean(process.env.GEMINI_API_KEY),
        },
        scheduler: { intervalMs: TICK_INTERVAL_MS, lastTick },
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        now: new Date().toISOString(),
      });
    }

    if (method === "GET" && path === "/api/health") {
      return json(res, 200, { ok: true });
    }

    if (method === "POST" && (path === "/api/telegram/webhook" || path === "/telegram/webhook")) {
      return handleWebhook(req, res, url);
    }

    if (method === "POST" && path === "/api/tick") {
      if (!isCronAuthorized(req, url)) return json(res, 401, { ok: false, error: "unauthorized" });
      let force = false;
      try {
        const body = JSON.parse((await readBody(req)) || "{}") as { force?: boolean };
        force = Boolean(body.force);
      } catch {
        /* empty body is fine */
      }
      const out = await doTick("dashboard", force);
      return json(res, out.ok ? 200 : 500, out);
    }

    if ((method === "GET" || method === "POST") && (path === "/api/cron/tick" || path === "/cron/tick")) {
      if (!process.env.CRON_SECRET) {
        return json(res, 503, { ok: false, error: "CRON_SECRET is not configured on the server" });
      }
      if (!isCronAuthorized(req, url)) return json(res, 401, { ok: false, error: "unauthorized" });
      const out = await doTick("cron");
      return json(res, out.ok ? 200 : 500, out);
    }

    if (method === "GET" && path === "/api/telegram/webhook") {
      return json(res, 405, { ok: false, error: "POST only" });
    }

    return json(res, 404, { ok: false, error: "not found" });
  };

  run().catch((e) => {
    console.error("[herald:server] request error:", e);
    if (!res.headersSent) json(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
    else res.end();
  });
});

/* --------------------------- internal scheduler --------------------------- */

async function scheduledTick(): Promise<void> {
  // Quiet hours, postingEnabled, caps and advisory lock are all enforced inside runTick.
  const out = await doTick("internal");
  if (!out.ok) console.error("[herald:server] internal tick error:", out.error);
}

const initialTimer = setTimeout(() => {
  ensureSchema()
    .then(() => scheduledTick())
    .catch((e) => console.error("[herald:server] startup init failed:", e instanceof Error ? e.message : e));
}, INITIAL_TICK_DELAY_MS);
initialTimer.unref?.();

const interval = setInterval(() => {
  void scheduledTick();
}, TICK_INTERVAL_MS);

/* -------------------------------- lifecycle ------------------------------- */

server.listen(PORT, HOST, () => {
  console.log(`[herald:server] listening on http://${HOST}:${PORT} (tick every ${Math.round(TICK_INTERVAL_MS / 1000)}s)`);
});

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[herald:server] ${signal} received, shutting down`);
  clearInterval(interval);
  clearTimeout(initialTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8_000).unref?.();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (e) => console.error("[herald:server] unhandled rejection:", e));
process.on("uncaughtException", (e) => console.error("[herald:server] uncaught exception:", e));
