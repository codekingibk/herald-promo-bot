"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, fmtWhen, webhookErrorFresh } from "@/lib/client";

type Settings = {
  botName: string;
  disclosure: string;
  ownerUsername: string;
  ownerTelegramId: string;
  postingEnabled: boolean;
  postingIntervalMinutes: number;
  jitterPercent: number;
  maxPostsPerGroupPerDay: number;
  globalDailyPostCap: number;
  jokeRatio: number;
  maxPostsPerTick: number;
  repliesEnabled: boolean;
  replyCooldownSeconds: number;
  maxRepliesPerGroupPerDay: number;
  globalHourlyReplyCap: number;
  replyDisclosure: "always" | "first_per_chat" | "when_asked";
  timezone: string;
  quietStartHour: number | null;
  quietEndHour: number | null;
  autoEnableOwnerAddedGroups: boolean;
  autoDetectReplies: boolean;
  tone: string;
  language: string;
  customInstructions: string;
  aiProvider: "auto" | "qasim" | "pollinations" | "groq" | "gemini";
  memorySize: number;
};

type StatsLite = {
  bot: { configured: boolean; dryRun: boolean; username: string | null; name: string | null };
  backend?: { configured: boolean; url: string | null; cronUrl: string; webhookUrl: string };
  webhook: { url: string | null; pending: number | null; lastError: string | null; lastErrorAt?: string | null };
  ai: { providerPref: string; qasim: boolean; groq: boolean; gemini: boolean; pollinations: boolean };
};

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function hourLabel(h: number) {
  return `${String(h).padStart(2, "0")}:00`;
}

export default function SettingsPage() {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [stats, setStats] = useState<StatsLite | null>(null);
  const [busy, setBusy] = useState("");
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        api<{ settings: Settings }>("/api/settings"),
        api<StatsLite>("/api/stats"),
      ]);
      setS(a.settings);
      setStats(b);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    load();
  }, [load]);

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    setS((cur) => (cur ? { ...cur, [key]: value } : cur));
  }

  function num(key: keyof Settings, raw: string) {
    const n = Number(raw);
    set(key, (Number.isFinite(n) ? n : 0) as never);
  }

  async function save() {
    if (!s) return;
    setBusy("save");
    try {
      const res = await api<{ settings: Settings }>("/api/settings", { method: "PATCH", json: s });
      setS(res.settings);
      toast.show("Settings saved.");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  async function connectBot() {
    setBusy("connect");
    try {
      const res = await api<{ ok: boolean; baseUrl: string; bot: { username?: string }; webhook: { url?: string }; profileErrors?: string[] }>(
        "/api/telegram/setup",
        { json: {} },
      );
      toast.show(
        `Connected @${res.bot.username || "bot"} — webhook set to ${res.webhook.url || res.baseUrl + "/api/telegram/webhook"}` +
          (res.profileErrors?.length ? ` (profile warning: ${res.profileErrors[0]})` : ""),
      );
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  if (!s) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Settings</h1>
            <div className="sub">Loading…</div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="sub">Connection, identity, posting schedule and reply guardrails. Changes apply instantly after saving.</div>
        </div>
        <div className="page-actions">
          <button className="btn primary" onClick={save} disabled={busy === "save"}>
            {busy === "save" ? <span className="spin" /> : null} Save settings
          </button>
        </div>
      </div>

      <div className="stack">
        {/* ---------------- connection ---------------- */}
        <div className="card">
          <div className="card-head">
            <h2>Telegram connection</h2>
            <span className={`badge ${stats?.webhook.url ? "ok" : "warn"}`}>
              <span className="dot" /> {stats?.webhook.url ? "webhook live" : "webhook not set"}
            </span>
          </div>
          <div className="form-grid">
            <div className="kv">
              <dt>Bot token</dt>
              <dd>
                {stats?.bot.configured ? (
                  <span className="badge ok">configured</span>
                ) : (
                  <span className="badge bad">TELEGRAM_BOT_TOKEN missing</span>
                )}{" "}
                {stats?.bot.dryRun && <span className="badge info">dry-run on</span>}
              </dd>
              <dt>Bot account</dt>
              <dd>{stats?.bot.username ? `@${stats.bot.username} (${stats.bot.name})` : "—"}</dd>
              <dt>Bot backend</dt>
              <dd>
                {stats?.backend?.configured ? (
                  <>
                    <span className="badge ok">Render</span>{" "}
                    <span className="mono" style={{ fontSize: 12 }}>{stats.backend.url}</span>
                  </>
                ) : (
                  <span className="badge warn">Vercel only — BOT_BACKEND_URL not set</span>
                )}
              </dd>
              <dt>Webhook URL</dt>
              <dd className="mono" style={{ fontSize: 12 }}>{stats?.webhook.url || "not set"}</dd>
              <dt>Pending updates</dt>
              <dd>{stats?.webhook.pending ?? "—"}</dd>
              {stats?.webhook.lastError && (
                <>
                  <dt>Last webhook error</dt>
                  <dd style={{ color: webhookErrorFresh(stats.webhook) ? "var(--bad)" : "var(--muted)" }}>
                    {stats.webhook.lastError}
                    {stats.webhook.lastErrorAt ? ` · ${fmtWhen(stats.webhook.lastErrorAt)}` : ""}
                    {!webhookErrorFresh(stats.webhook) && stats.webhook.pending === 0 ? " · resolved" : ""}
                  </dd>
                </>
              )}
              <dt>Cron endpoint</dt>
              <dd className="mono" style={{ fontSize: 12 }}>
                {(stats?.backend?.configured ? stats.backend.url : origin) + "/api/cron/tick?key=CRON_SECRET"}
              </dd>
            </div>
            <div>
              <p style={{ color: "var(--muted)", fontSize: 13.5, marginTop: 0 }}>
                <strong>Connect bot</strong> registers the webhook with Telegram, sets the bot&apos;s bio so everyone can see it&apos;s an
                AI assistant for <code>@{s.ownerUsername}</code>, and installs the <code>/projects</code> and owner commands.
              </p>
              <div className="inline" style={{ marginBottom: 14 }}>
                <button className="btn primary" onClick={connectBot} disabled={busy === "connect" || !stats?.bot.configured}>
                  {busy === "connect" ? <span className="spin" /> : null} Connect / update webhook
                </button>
                <button className="btn ghost" onClick={load} disabled={!!busy}>Refresh status</button>
              </div>
              <p style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>
                <strong>Autonomous posting needs a heartbeat.</strong> The webhook and scheduler run on the Render backend
                {stats?.backend?.configured ? ` (${stats.backend.url})` : ""}. Point a free scheduler (cron-job.org, every 5 minutes) at the
                cron URL above so the free Render instance stays awake; Vercel Cron also forwards its daily tick there. The endpoint is
                safe to hit often — it only posts when a group is actually due.
              </p>
            </div>
          </div>
        </div>

        {/* ---------------- identity ---------------- */}
        <div className="card">
          <div className="card-head">
            <h2>Identity &amp; disclosure</h2>
            <span className="badge info">transparency</span>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Bot display name</label>
              <input className="input" value={s.botName} onChange={(e) => set("botName", e.target.value)} />
            </div>
            <div className="field">
              <label>Owner username (your Telegram @, without @)</label>
              <input className="input" value={s.ownerUsername} onChange={(e) => set("ownerUsername", e.target.value)} />
            </div>
            <div className="field">
              <label>Owner Telegram ID</label>
              <input className="input" value={s.ownerTelegramId} onChange={(e) => set("ownerTelegramId", e.target.value)} />
              <span className="help">Only this account gets admin commands in DM. All other accounts&apos; groups always wait for your approval.</span>
            </div>
            <div className="field">
              <label>AI provider</label>
              <select className="select" value={s.aiProvider} onChange={(e) => set("aiProvider", e.target.value as Settings["aiProvider"])}>
                <option value="auto">Auto — QasimDev → Groq → Gemini → Pollinations (all free)</option>
                <option value="qasim">QasimDev Gemini Flash first → Pollinations fallback (free)</option>
                <option value="pollinations">Pollinations only — free, 1 req / 45 s</option>
                <option value="groq">Groq first → Pollinations fallback (needs GROQ_API_KEY)</option>
                <option value="gemini">Gemini first → Pollinations fallback (needs GEMINI_API_KEY)</option>
              </select>
              <span className="help">
                Free, no signup: QasimDev {stats?.ai.qasim ? "✓" : "—"} (Gemini Flash via api.qasimdev.dpdns.org, key <code>qasim-dev</code>) ·
                Groq {stats?.ai.groq ? "✓" : "—"} · Gemini {stats?.ai.gemini ? "✓" : "—"} · Pollinations ✓. QasimDev answers in ~0.5–3 s with
                no tight limit, so it sits first in Auto; Pollinations is the last-resort fallback.
              </span>
            </div>
            <div className="field full">
              <label>AI disclosure footer</label>
              <textarea className="textarea" value={s.disclosure} onChange={(e) => set("disclosure", e.target.value)} />
              <span className="help">Appended to every autonomous post (promo and joke). Make sure it says you&apos;re an AI and that you&apos;re posting for @{s.ownerUsername}, not them.</span>
            </div>
            <div className="field">
              <label>Disclosure on replies</label>
              <select
                className="select"
                value={s.replyDisclosure}
                onChange={(e) => set("replyDisclosure", e.target.value as Settings["replyDisclosure"])}
              >
                <option value="first_per_chat">First reply in each chat</option>
                <option value="always">Always</option>
                <option value="when_asked">Only when someone asks if it&apos;s an AI/bot</option>
              </select>
              <span className="help">The bot&apos;s Telegram bio always says it&apos;s an AI assistant either way.</span>
            </div>
            <div className="field">
              <label>Tone</label>
              <input className="input" value={s.tone} onChange={(e) => set("tone", e.target.value)} />
            </div>
            <div className="field">
              <label>Language</label>
              <input className="input" value={s.language} onChange={(e) => set("language", e.target.value)} placeholder="auto" />
              <span className="help">Use <code>auto</code> to mirror whatever language the chat uses.</span>
            </div>
            <div className="field full">
              <label>Extra instructions for the AI (optional)</label>
              <textarea
                className="textarea"
                value={s.customInstructions}
                onChange={(e) => set("customInstructions", e.target.value)}
                placeholder="e.g. Never mention prices. Always mention the Telegram bot when promoting Voicefy. Keep replies under 2 sentences."
              />
            </div>
          </div>
        </div>

        {/* ---------------- posting ---------------- */}
        <div className="card">
          <div className="card-head">
            <h2>Autonomous posting</h2>
            <label className="inline" style={{ gap: 8 }}>
              <span className="sub" style={{ fontSize: 13 }}>{s.postingEnabled ? "Enabled" : "Paused"}</span>
              <label className="toggle">
                <input type="checkbox" checked={s.postingEnabled} onChange={(e) => set("postingEnabled", e.target.checked)} />
                <span />
              </label>
            </label>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Minutes between posts per group</label>
              <input className="input" type="number" min={5} max={10080} value={s.postingIntervalMinutes} onChange={(e) => num("postingIntervalMinutes", e.target.value)} />
              <span className="help">{Math.round((s.postingIntervalMinutes / 60) * 10) / 10} hours on average, then jittered ±{s.jitterPercent}%.</span>
            </div>
            <div className="field">
              <label>Jitter (± %)</label>
              <input className="input" type="number" min={0} max={90} value={s.jitterPercent} onChange={(e) => num("jitterPercent", e.target.value)} />
              <span className="help">Random spread so posts never look scheduled.</span>
            </div>
            <div className="field">
              <label>Max posts per group per 24h</label>
              <input className="input" type="number" min={1} max={20} value={s.maxPostsPerGroupPerDay} onChange={(e) => num("maxPostsPerGroupPerDay", e.target.value)} />
            </div>
            <div className="field">
              <label>Global cap per 24h (all groups)</label>
              <input className="input" type="number" min={1} max={100} value={s.globalDailyPostCap} onChange={(e) => num("globalDailyPostCap", e.target.value)} />
            </div>
            <div className="field">
              <label>Joke / meme share (%)</label>
              <input className="input" type="number" min={0} max={100} value={s.jokeRatio} onChange={(e) => num("jokeRatio", e.target.value)} />
              <span className="help">Chance a due post is a joke instead of a promo. 25 = roughly 1 in 4.</span>
            </div>
            <div className="field">
              <label>Max posts per scheduler tick</label>
              <input className="input" type="number" min={1} max={5} value={s.maxPostsPerTick} onChange={(e) => num("maxPostsPerTick", e.target.value)} />
            </div>
            <div className="field">
              <label>Timezone</label>
              <input className="input" value={s.timezone} onChange={(e) => set("timezone", e.target.value)} placeholder="Africa/Lagos" />
              <span className="help">IANA name. Used for quiet hours.</span>
            </div>
            <div className="field">
              <label>Quiet hours (no autonomous posts)</label>
              <div className="inline" style={{ flexWrap: "nowrap" }}>
                <select
                  className="select"
                  value={s.quietStartHour === null ? "" : String(s.quietStartHour)}
                  onChange={(e) => set("quietStartHour", e.target.value === "" ? null : Number(e.target.value))}
                >
                  <option value="">Off</option>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>{hourLabel(h)}</option>
                  ))}
                </select>
                <span style={{ color: "var(--dim)" }}>→</span>
                <select
                  className="select"
                  value={s.quietEndHour === null ? "" : String(s.quietEndHour)}
                  onChange={(e) => set("quietEndHour", e.target.value === "" ? null : Number(e.target.value))}
                >
                  <option value="">Off</option>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>{hourLabel(h)}</option>
                  ))}
                </select>
              </div>
              <span className="help">Wraps midnight automatically (e.g. 23:00 → 07:00). Set both to Off to disable.</span>
            </div>
          </div>
        </div>

        {/* ---------------- replies ---------------- */}
        <div className="card">
          <div className="card-head">
            <h2>Replies &amp; anti-spam guardrails</h2>
            <label className="inline" style={{ gap: 8 }}>
              <span className="sub" style={{ fontSize: 13 }}>{s.repliesEnabled ? "Replies on" : "Replies off"}</span>
              <label className="toggle">
                <input type="checkbox" checked={s.repliesEnabled} onChange={(e) => set("repliesEnabled", e.target.checked)} />
                <span />
              </label>
            </label>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Per-group reply cooldown (seconds)</label>
              <input className="input" type="number" min={0} max={3600} value={s.replyCooldownSeconds} onChange={(e) => num("replyCooldownSeconds", e.target.value)} />
              <span className="help">Minimum gap between two replies in the same group.</span>
            </div>
            <div className="field">
              <label>Max replies per group per 24h</label>
              <input className="input" type="number" min={1} max={200} value={s.maxRepliesPerGroupPerDay} onChange={(e) => num("maxRepliesPerGroupPerDay", e.target.value)} />
            </div>
            <div className="field">
              <label>Global reply cap per hour (all groups)</label>
              <input className="input" type="number" min={1} max={500} value={s.globalHourlyReplyCap} onChange={(e) => num("globalHourlyReplyCap", e.target.value)} />
            </div>
            <div className="field">
              <label>Recent posts the AI remembers (to avoid repeats)</label>
              <input className="input" type="number" min={0} max={30} value={s.memorySize} onChange={(e) => num("memorySize", e.target.value)} />
            </div>
            <div className="field">
              <label>When you add the bot to a group</label>
              <label className="inline" style={{ gap: 8, height: 36 }}>
                <label className="toggle">
                  <input type="checkbox" checked={s.autoEnableOwnerAddedGroups} onChange={(e) => set("autoEnableOwnerAddedGroups", e.target.checked)} />
                  <span />
                </label>
                <span className="help">
                  {s.autoEnableOwnerAddedGroups
                    ? "On — groups YOU add start posting automatically"
                    : "Off (default) — new groups wait as Pending approval"}
                </span>
              </label>
              <span className="help">
                Off by default: the bot never starts posting just because it was added to a chat. Every new chat lands as{" "}
                <strong>Pending approval</strong> and you opt it in on the Groups page (or bulk-approve all pending). Replies only fire
                when tagged, and never in pending chats.
              </span>
            </div>
            <div className="field">
              <label>When the bot joins a new group</label>
              <label className="inline" style={{ gap: 8, height: 36 }}>
                <label className="toggle">
                  <input type="checkbox" checked={s.autoDetectReplies} onChange={(e) => set("autoDetectReplies", e.target.checked)} />
                  <span />
                </label>
                <span className="help">Allow @mention replies in new groups</span>
              </label>
              <span className="help">Replies only ever fire when the bot is tagged or someone replies to one of its messages.</span>
            </div>
          </div>
        </div>
      </div>

      <div className="inline" style={{ marginTop: 18, justifyContent: "flex-end" }}>
        <button className="btn primary" onClick={save} disabled={busy === "save"}>
          {busy === "save" ? <span className="spin" /> : null} Save settings
        </button>
      </div>

      {toast.node}
    </>
  );
}
