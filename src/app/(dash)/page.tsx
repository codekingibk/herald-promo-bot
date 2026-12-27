"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, fmtRel, fmtWhen, KIND_LABEL, KIND_TONE, statusTone, webhookErrorFresh } from "@/lib/client";

type Stats = {
  bot: { configured: boolean; dryRun: boolean; username: string | null; name: string | null };
  webhook: { url: string | null; pending: number | null; lastError: string | null; lastErrorAt?: string | null };
  counts: {
    groups_total: number;
    groups_enabled: number;
    groups_restricted: number;
    groups_pending: number;
    replies_on: number;
    posts_24h: number;
    posts_7d: number;
    replies_24h: number;
    replies_7d: number;
    failed_24h: number;
    projects_on: number;
    projects_total: number;
  };
  byKind7d: { promo: number; joke: number; reply: number; manual: number };
  ai: { providerPref: string; qasim: boolean; groq: boolean; gemini: boolean; pollinations: boolean };
  backend?: { configured: boolean; url: string | null; cronUrl: string; webhookUrl: string };
  settings: {
    botName: string;
    ownerUsername: string;
    postingEnabled: boolean;
    repliesEnabled: boolean;
    postingIntervalMinutes: number;
    maxPostsPerGroupPerDay: number;
    globalDailyPostCap: number;
    jokeRatio: number;
    timezone: string;
    quietStartHour: number | null;
    quietEndHour: number | null;
    replyDisclosure: string;
  };
  activity: Array<{
    id: number;
    created_at: string;
    kind: string;
    chat_title: string | null;
    chat_id: string | null;
    content: string;
    status: string;
    provider: string | null;
    triggered_by: string | null;
  }>;
};

type TickOutcome = {
  chatId: string;
  title: string;
  kind: string;
  project?: string;
  ok: boolean;
  status: string;
  provider?: string;
  error?: string;
};
type TickResult = {
  ranAt: string;
  skipped: string | null;
  posted: TickOutcome[];
  due: number;
  notes: string[];
};

function describeTick(r: TickResult): string {
  if (!r.posted.length) return r.skipped || r.notes[0] || "Nothing due right now.";
  return r.posted
    .map((p) => `${p.kind}${p.project ? ` (${p.project})` : ""} → ${p.title || p.chatId}: ${p.status}${p.error ? ` — ${p.error}` : ""}`)
    .join(" · ");
}

function quietLabel(s: Stats["settings"]): string {
  if (s.quietStartHour === null || s.quietEndHour === null || s.quietStartHour === s.quietEndHour) return "no quiet hours";
  return `quiet ${String(s.quietStartHour).padStart(2, "0")}:00–${String(s.quietEndHour).padStart(2, "0")}:00`;
}

export default function OverviewPage() {
  const toast = useToast();
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>("");
  const [tick, setTick] = useState<TickResult | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await api<Stats>("/api/stats");
      setStats(s);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  async function runTick(force: boolean) {
    setBusy(force ? "force" : "tick");
    try {
      const res = await api<{ result: TickResult }>("/api/tick", { json: { force } });
      setTick(res.result);
      toast.show(describeTick(res.result), res.result.posted.some((p) => !p.ok) ? "err" : "ok");
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  async function testAi() {
    setBusy("ai");
    try {
      const res = await api<{ ok: boolean; provider: string; text: string; ms: number }>("/api/ai/test", { method: "POST" });
      toast.show(`AI responded via ${res.provider} in ${res.ms} ms (“${res.text.slice(0, 40)}”)`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  async function togglePosting() {
    if (!stats) return;
    setBusy("posting");
    try {
      await api("/api/settings", { method: "PATCH", json: { postingEnabled: !stats.settings.postingEnabled } });
      toast.show(stats.settings.postingEnabled ? "Auto-posting paused." : "Auto-posting resumed.");
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  if (!stats) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Overview</h1>
            <div className="sub">Loading console…</div>
          </div>
        </div>
        {error && <div className="banner bad"><div>{error}</div></div>}
      </>
    );
  }

  const c = stats.counts;
  const s = stats.settings;
  const botLabel = stats.bot.username ? `@${stats.bot.username}` : stats.bot.name || "your bot";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <div className="sub">
            {s.botName} posts about {s.ownerUsername ? `@${s.ownerUsername}` : "your"}&apos;s projects, drops the odd joke, and answers only when tagged.
            {stats.bot.configured ? ` Connected as ${botLabel}.` : ""}
          </div>
        </div>
        <div className="page-actions">
          <button className="btn ghost sm" onClick={() => load()}>Refresh</button>
          <button className="btn primary sm" onClick={togglePosting} disabled={busy === "posting"}>
            {s.postingEnabled ? "Pause auto-posting" : "Resume auto-posting"}
          </button>
        </div>
      </div>

      {!stats.bot.configured && (
        <div className="banner">
          <div>
            <strong>Telegram bot token is missing.</strong> Add <code>TELEGRAM_BOT_TOKEN</code> to the Render backend and to Vercel
            (dashboard status / manual sends), redeploy both, then hit <em>Connect bot</em> on the Settings page.
          </div>
          <Link className="btn sm" href="/settings">Open settings</Link>
        </div>
      )}
      {stats.bot.configured && !stats.webhook.url && (
        <div className="banner">
          <div>
            <strong>Webhook not set.</strong> Telegram doesn&apos;t know where to deliver group messages yet, so replies and new groups
            won&apos;t work until you connect the bot.
          </div>
          <Link className="btn sm" href="/settings">Connect bot</Link>
        </div>
      )}
      {stats.bot.dryRun && (
        <div className="banner info">
          <div>
            <strong>Dry-run mode is on</strong> (<code>TELEGRAM_DRY_RUN=1</code>). Messages are generated and logged but never sent to
            Telegram. Turn this off in production.
          </div>
        </div>
      )}
      {!stats.backend?.configured && (
        <div className="banner info">
          <div>
            <strong>Bot backend is not configured.</strong> Set <code>BOT_BACKEND_URL</code> to the Render backend URL
            (e.g. <code>https://herald-backend.onrender.com</code>) in Vercel so the webhook and scheduler run on Render instead of
            Vercel functions.
          </div>
        </div>
      )}
      {stats.settings.postingEnabled && stats.ai.providerPref === "pollinations" && (
        <div className="banner info">
          <div>
            <strong>Pollinations is selected on its own.</strong> The anonymous tier allows 1 request every 45 s per network, so fast
            bursts fall back to built-in copy. Pick <em>Auto</em> in Settings to use QasimDev&apos;s free Gemini Flash first with
            Pollinations only as fallback.
          </div>
        </div>
      )}
      {stats.webhook.lastError && webhookErrorFresh(stats.webhook) && (
        <div className="banner bad">
          <div>
            <strong>Telegram webhook error:</strong> {stats.webhook.lastError}
          </div>
        </div>
      )}

      <div className="grid cols-4">
        <div className="card stat">
          <div className="glow" />
          <div className="label">Auto-posting</div>
          <div className="value" style={{ color: s.postingEnabled ? "var(--ok)" : "var(--warn)" }}>
            {s.postingEnabled ? "On" : "Paused"}
          </div>
          <div className="hint">
            ~{s.postingIntervalMinutes} min/group · max {s.maxPostsPerGroupPerDay}/day · {s.jokeRatio}% jokes
          </div>
        </div>
        <div className="card stat">
          <div className="label">Groups</div>
          <div className="value">
            {c.groups_enabled} <small>/ {c.groups_total} active</small>
          </div>
          <div className="hint">
            {c.groups_restricted > 0 ? `${c.groups_restricted} restricted · ` : ""}
            {c.groups_pending > 0 ? `${c.groups_pending} pending review · ` : ""}
            {c.replies_on} answering
          </div>
        </div>
        <div className="card stat">
          <div className="label">Posts · last 24h</div>
          <div className="value">
            {c.posts_24h} <small>/ {s.globalDailyPostCap} cap</small>
          </div>
          <div className="hint">
            {c.posts_7d} in 7 days · {c.failed_24h} failed
          </div>
        </div>
        <div className="card stat">
          <div className="label">Replies · last 24h</div>
          <div className="value">
            {c.replies_24h} <small>/ 7d: {c.replies_7d}</small>
          </div>
          <div className="hint">only when tagged or replied to</div>
        </div>
      </div>

      <div className="grid cols-2" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <h2>Controls</h2>
            <span className="badge muted">{s.timezone}</span>
          </div>
          <div className="inline" style={{ marginBottom: 12 }}>
            <button className="btn" onClick={() => runTick(false)} disabled={!!busy}>
              {busy === "tick" ? <span className="spin" /> : null} Run scheduler now
            </button>
            <button className="btn" onClick={() => runTick(true)} disabled={!!busy} title="Ignores the schedule and posts a promo to the most eligible group right now">
              {busy === "force" ? <span className="spin" /> : null} Force a promo post
            </button>
            <button className="btn ghost" onClick={testAi} disabled={!!busy}>
              {busy === "ai" ? <span className="spin" /> : null} Test AI
            </button>
          </div>
          <div className="kv">
            <dt>Schedule</dt>
            <dd>
              one post every ~{s.postingIntervalMinutes} min per group (jittered), at most {s.maxPostsPerGroupPerDay}/group and{" "}
              {s.globalDailyPostCap} total per 24h
            </dd>
            <dt>Quiet hours</dt>
            <dd>{quietLabel(s)}</dd>
            <dt>Replies</dt>
            <dd>{s.repliesEnabled ? "on — only when mentioned or replied to" : "off"}</dd>
          </div>

          {tick && (
            <div className="card tight" style={{ marginTop: 14, background: "var(--panel-3)" }}>
              <div className="card-sub" style={{ marginBottom: 6 }}>
                Last manual tick · {fmtWhen(tick.ranAt)} · due {tick.due}
              </div>
              <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5 }}>{describeTick(tick)}</div>
              {tick.notes.length > 0 && (
                <div className="sub" style={{ marginTop: 6, color: "var(--dim)", fontSize: 12.5 }}>
                  {tick.notes.join(" · ")}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Bot &amp; free AI</h2>
            <span className={`badge ${stats.webhook.url ? "ok" : "warn"}`}>
              <span className="dot" /> {stats.webhook.url ? "webhook live" : "webhook missing"}
            </span>
          </div>
          <div className="kv">
            <dt>Bot</dt>
            <dd>{stats.bot.configured ? botLabel : "token not configured"}</dd>
            <dt>Bot backend</dt>
            <dd>{stats.backend?.configured ? <>Render — <span className="mono" style={{ fontSize: 12 }}>{stats.backend.url}</span></> : "Vercel functions (BOT_BACKEND_URL not set)"}</dd>
            <dt>AI order</dt>
            <dd>
              {stats.ai.providerPref === "auto" ? "auto" : stats.ai.providerPref} —{" "}
              {stats.ai.providerPref === "auto"
                ? [
                    "QasimDev Gemini Flash (free)",
                    stats.ai.groq ? "Groq (key set)" : null,
                    stats.ai.gemini ? "Gemini (key set)" : null,
                    "Pollinations (last resort)",
                  ]
                    .filter(Boolean)
                    .join(" → ")
                : stats.ai.providerPref === "qasim"
                  ? "QasimDev Gemini Flash → Pollinations fallback"
                  : stats.ai.providerPref === "groq"
                    ? "Groq → Pollinations fallback"
                    : stats.ai.providerPref === "gemini"
                      ? "Gemini → Pollinations fallback"
                      : "Pollinations only"}
            </dd>
            <dt>Keys present</dt>
            <dd className="chips">
              <span className="badge ok">QasimDev ✓</span>
              <span className={`badge ${stats.ai.groq ? "ok" : "muted"}`}>Groq {stats.ai.groq ? "✓" : "—"}</span>
              <span className={`badge ${stats.ai.gemini ? "ok" : "muted"}`}>Gemini {stats.ai.gemini ? "✓" : "—"}</span>
              <span className="badge ok">Pollinations ✓</span>
            </dd>
            <dt>Webhook</dt>
            <dd className="mono" style={{ fontSize: 12 }}>{stats.webhook.url || "not set"}</dd>
            <dt>Projects</dt>
            <dd>
              {c.projects_on} enabled / {c.projects_total} total · <Link href="/projects">manage</Link>
            </dd>
            <dt>Activity mix · 7d</dt>
            <dd className="chips">
              <span className="badge ok">promo {stats.byKind7d.promo}</span>
              <span className="badge violet">joke {stats.byKind7d.joke}</span>
              <span className="badge info">reply {stats.byKind7d.reply}</span>
              <span className="badge warn">manual {stats.byKind7d.manual}</span>
            </dd>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <h2>Recent activity</h2>
          <Link href="/activity" className="btn ghost sm">View all</Link>
        </div>
        {stats.activity.length === 0 ? (
          <div className="empty">
            <strong>Nothing yet</strong>
            Posts and replies will show up here as soon as the bot starts working.
          </div>
        ) : (
          <div className="feed">
            {stats.activity.map((a) => (
              <div className="feed-item" key={a.id}>
                <div className="meta">
                  <div className="chips">
                    <span className={`badge ${KIND_TONE[a.kind] || "muted"}`}>{KIND_LABEL[a.kind] || a.kind}</span>
                    <span className={`badge ${statusTone(a.status)}`}>{a.status}</span>
                  </div>
                  <span className="time" title={fmtWhen(a.created_at)}>{fmtRel(a.created_at)}</span>
                </div>
                <div className="body">
                  <div className="chat">
                    {a.chat_title || a.chat_id || "—"}
                    {a.triggered_by ? ` · ${a.triggered_by}` : ""}
                    {a.provider ? ` · ${a.provider}` : ""}
                  </div>
                  <div className="text">{a.content}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {toast.node}
    </>
  );
}
