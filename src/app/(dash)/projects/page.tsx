"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, fmtRel } from "@/lib/client";

type Project = {
  id: number;
  name: string;
  tagline: string;
  url: string;
  bot_username: string;
  description: string;
  features: string;
  cta: string;
  keywords: string;
  notes: string;
  enabled: boolean;
  weight: number;
  last_promoted_at: string | null;
};

type Draft = {
  id?: number;
  name: string;
  tagline: string;
  url: string;
  bot_username: string;
  description: string;
  features: string;
  cta: string;
  keywords: string;
  notes: string;
  enabled: boolean;
  weight: number;
};

const EMPTY: Draft = {
  name: "",
  tagline: "",
  url: "",
  bot_username: "",
  description: "",
  features: "",
  cta: "",
  keywords: "",
  notes: "",
  enabled: true,
  weight: 1,
};

function toDraft(p: Project): Draft {
  return {
    id: p.id,
    name: p.name,
    tagline: p.tagline,
    url: p.url,
    bot_username: p.bot_username,
    description: p.description,
    features: p.features,
    cta: p.cta,
    keywords: p.keywords,
    notes: p.notes,
    enabled: p.enabled,
    weight: p.weight,
  };
}

export default function ProjectsPage() {
  const toast = useToast();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ projects: Project[] }>("/api/projects");
      setProjects(res.projects);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setLoaded(true);
    }
  }, [toast]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
  }

  async function save() {
    if (!draft) return;
    if (!draft.name.trim()) {
      toast.show("Give the project a name.", "err");
      return;
    }
    setSaving(true);
    try {
      if (draft.id) {
        await api("/api/projects", { method: "PATCH", json: draft });
        toast.show(`Saved ${draft.name}.`);
      } else {
        const { id: _omit, ...rest } = draft;
        void _omit;
        await api("/api/projects", { method: "POST", json: rest });
        toast.show(`Added ${draft.name}.`);
      }
      setDraft(null);
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(p: Project) {
    setBusy(p.id);
    try {
      await api("/api/projects", { method: "PATCH", json: { id: p.id, enabled: !p.enabled } });
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(null);
    }
  }

  async function remove(p: Project) {
    if (!window.confirm(`Delete "${p.name}"? Past posts stay in the activity log.`)) return;
    setBusy(p.id);
    try {
      await api("/api/projects", { method: "DELETE", json: { id: p.id } });
      toast.show(`Deleted ${p.name}.`);
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <div className="sub">
            Everything the bot knows about what you build. Promo posts and answers are grounded only in these facts — edit freely, the
            bot never invents features or pricing. Projects that have gone longest without a mention get picked first.
          </div>
        </div>
        <div className="page-actions">
          {!draft && (
            <button className="btn primary" onClick={() => setDraft({ ...EMPTY })}>
              + New project
            </button>
          )}
        </div>
      </div>

      {draft && (
        <div className="card" style={{ marginBottom: 16, borderColor: "rgba(94,234,212,0.35)" }}>
          <div className="card-head">
            <h2>{draft.id ? `Edit ${draft.name}` : "New project"}</h2>
            <span className="badge info">grounding facts</span>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Name</label>
              <input className="input" value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder="Voicefy" />
            </div>
            <div className="field">
              <label>Tagline</label>
              <input className="input" value={draft.tagline} onChange={(e) => set("tagline", e.target.value)} placeholder="One line: what it does" />
            </div>
            <div className="field">
              <label>Website URL</label>
              <input className="input" value={draft.url} onChange={(e) => set("url", e.target.value)} placeholder="https://…" />
            </div>
            <div className="field">
              <label>Telegram bot username</label>
              <input className="input" value={draft.bot_username} onChange={(e) => set("bot_username", e.target.value.replace(/^@/, ""))} placeholder="voicefy_Bot (no @)" />
            </div>
            <div className="field full">
              <label>What it is</label>
              <textarea className="textarea" value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder="Plain description of the product, what problem it solves and for whom." />
            </div>
            <div className="field full">
              <label>Real features</label>
              <textarea className="textarea" value={draft.features} onChange={(e) => set("features", e.target.value)} placeholder="Semicolon or comma separated list of real, shipped features." />
              <span className="help">Only put things that actually work — the bot treats this as the whole truth.</span>
            </div>
            <div className="field">
              <label>Preferred call to action</label>
              <input className="input" value={draft.cta} onChange={(e) => set("cta", e.target.value)} placeholder="Try it at … / message @bot" />
            </div>
            <div className="field">
              <label>Topics / keywords</label>
              <input className="input" value={draft.keywords} onChange={(e) => set("keywords", e.target.value)} placeholder="voice, tts, cloning, narration (answers matching these get this project)" />
            </div>
            <div className="field full">
              <label>Angle notes (optional)</label>
              <textarea className="textarea" value={draft.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Things the bot should lean into or avoid when promoting it." />
            </div>
            <div className="field">
              <label>Weight: {draft.weight}</label>
              <input type="range" min={1} max={10} step={1} value={draft.weight} onChange={(e) => set("weight", Number(e.target.value))} />
              <span className="help">How often this project gets picked relative to the others (1–10).</span>
            </div>
            <div className="field">
              <label>Enabled</label>
              <div className="inline" style={{ height: 36 }}>
                <label className="toggle">
                  <input type="checkbox" checked={draft.enabled} onChange={(e) => set("enabled", e.target.checked)} />
                  <span />
                </label>
                <span className="help">{draft.enabled ? "Bot can promote it" : "Hidden from posts and answers"}</span>
              </div>
            </div>
          </div>
          <div className="inline" style={{ marginTop: 16, justifyContent: "flex-end" }}>
            <button className="btn ghost" onClick={() => setDraft(null)} disabled={saving}>Cancel</button>
            <button className="btn primary" onClick={save} disabled={saving}>
              {saving ? <span className="spin" /> : null} {draft.id ? "Save changes" : "Add project"}
            </button>
          </div>
        </div>
      )}

      {!loaded ? (
        <div className="empty">Loading projects…</div>
      ) : projects.length === 0 ? (
        <div className="empty">
          <strong>No projects yet</strong>
          Add the first thing the bot should promote.
        </div>
      ) : (
        <div className="stack">
          {projects.map((p) => (
            <div className="card" key={p.id}>
              <div className="card-head" style={{ alignItems: "flex-start" }}>
                <div>
                  <div className="inline" style={{ gap: 8 }}>
                    <h2 style={{ fontSize: 17 }}>{p.name}</h2>
                    <span className={`badge ${p.enabled ? "ok" : "muted"}`}>{p.enabled ? "Enabled" : "Hidden"}</span>
                    <span className="badge muted">weight {p.weight}</span>
                  </div>
                  <div className="sub" style={{ color: "var(--muted)", marginTop: 3 }}>{p.tagline}</div>
                </div>
                <div className="inline">
                  <label className="toggle" title={p.enabled ? "Disable" : "Enable"}>
                    <input type="checkbox" checked={p.enabled} disabled={busy === p.id} onChange={() => toggleEnabled(p)} />
                    <span />
                  </label>
                  <button className="btn sm" onClick={() => setDraft(toDraft(p))}>Edit</button>
                  <button className="btn sm danger" onClick={() => remove(p)} disabled={busy === p.id}>Delete</button>
                </div>
              </div>

              <div className="kv" style={{ marginTop: 10 }}>
                {p.description && (
                  <>
                    <dt>What it is</dt>
                    <dd>{p.description}</dd>
                  </>
                )}
                {p.features && (
                  <>
                    <dt>Features</dt>
                    <dd>{p.features}</dd>
                  </>
                )}
                {p.cta && (
                  <>
                    <dt>Call to action</dt>
                    <dd>{p.cta}</dd>
                  </>
                )}
                {p.keywords && (
                  <>
                    <dt>Keywords</dt>
                    <dd>{p.keywords}</dd>
                  </>
                )}
                {p.notes && (
                  <>
                    <dt>Angle notes</dt>
                    <dd>{p.notes}</dd>
                  </>
                )}
                <dt>Links</dt>
                <dd>
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer">
                      {p.url}
                    </a>
                  )}
                  {p.url && p.bot_username ? " · " : ""}
                  {p.bot_username && (
                    <a href={`https://t.me/${p.bot_username}`} target="_blank" rel="noreferrer">
                      @{p.bot_username}
                    </a>
                  )}
                  {!p.url && !p.bot_username && "—"}
                </dd>
                <dt>Last promoted</dt>
                <dd>{p.last_promoted_at ? `${fmtRel(p.last_promoted_at)} (${new Date(p.last_promoted_at).toLocaleString()})` : "never"}</dd>
              </div>
            </div>
          ))}
        </div>
      )}

      {toast.node}
    </>
  );
}
