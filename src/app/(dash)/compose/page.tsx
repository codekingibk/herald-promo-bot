"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/client";

type GroupLite = { chat_id: string; title: string; username: string | null; enabled: boolean; can_post: boolean; status: string };
type ProjectLite = { id: number; name: string; enabled: boolean };

export default function ComposePage() {
  const toast = useToast();
  const [groups, setGroups] = useState<GroupLite[]>([]);
  const [projects, setProjects] = useState<ProjectLite[]>([]);
  const [kind, setKind] = useState<"promo" | "joke" | "custom">("promo");
  const [chatId, setChatId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [hint, setHint] = useState("");
  const [body, setBody] = useState("");
  const [provider, setProvider] = useState("");
  const [projectName, setProjectName] = useState("");
  const [generating, setGenerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [g, p] = await Promise.all([
        api<{ groups: GroupLite[] }>("/api/groups"),
        api<{ projects: ProjectLite[] }>("/api/projects"),
      ]);
      setGroups(g.groups);
      setProjects(p.projects);
      setChatId((cur) => {
        if (cur) return cur;
        const pref = g.groups.find((x) => x.enabled && x.can_post) || g.groups.find((x) => x.can_post) || g.groups[0];
        return pref?.chat_id || "";
      });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generate() {
    setGenerating(true);
    try {
      const res = await api<{ full: string; provider: string; project: { name: string } | null; errors?: string[] }>("/api/compose", {
        json: {
          action: "generate",
          kind,
          projectId: kind === "promo" && projectId ? Number(projectId) : undefined,
          hint,
        },
      });
      setBody(res.full);
      setProvider(res.provider);
      setProjectName(res.project?.name || "");
      toast.show(`Draft ready (${res.provider}). Read it, tweak it, then send.`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setGenerating(false);
    }
  }

  async function send() {
    if (!chatId) {
      toast.show("Pick a chat first.", "err");
      return;
    }
    if (!body.trim()) {
      toast.show("Nothing to send yet — generate or write a message.", "err");
      return;
    }
    if (body.length > 4096) {
      toast.show("Telegram messages are capped at 4096 characters.", "err");
      return;
    }
    const chat = groups.find((g) => g.chat_id === chatId);
    if (!window.confirm(`Send this message to "${chat?.title || chatId}" now?`)) return;
    setSending(true);
    try {
      const res = await api<{ ok: boolean; dry: boolean }>("/api/compose", {
        json: { action: "send", chatId, text: body, kind, provider: provider ? `compose:${provider}` : "compose:manual" },
      });
      toast.show(res.dry ? "Dry-run: logged as sent (nothing actually went to Telegram)." : `Sent to "${chat?.title || chatId}".`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setSending(false);
    }
  }

  const chat = groups.find((g) => g.chat_id === chatId);
  const over = body.length > 4096;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Compose</h1>
          <div className="sub">
            Write something by hand or let the AI draft it, check the preview, then send it to one of your groups. Messages land in the
            activity log like everything else.
          </div>
        </div>
      </div>

      {loaded && groups.length === 0 && (
        <div className="banner">
          <div>
            <strong>No chats yet.</strong> Add the bot to a Telegram group and it shows up on the Groups page.
          </div>
          <Link className="btn sm" href="/groups">Go to groups</Link>
        </div>
      )}

      <div className="grid cols-2" style={{ alignItems: "start" }}>
        <div className="card">
          <div className="card-head">
            <h2>1 · Brief</h2>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Type</label>
              <select className="select" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="promo">Promo post (a project)</option>
                <option value="joke">Joke / meme caption</option>
                <option value="custom">Custom AI message (announcement…)</option>
              </select>
            </div>
            <div className="field">
              <label>Send to</label>
              <select className="select" value={chatId} onChange={(e) => setChatId(e.target.value)}>
                {groups.length === 0 && <option value="">No groups yet</option>}
                {groups.map((g) => (
                  <option key={g.chat_id} value={g.chat_id}>
                    {g.title || g.chat_id}
                    {g.enabled ? "" : " (posting off)"}
                    {g.can_post ? "" : " (restricted)"}
                  </option>
                ))}
              </select>
            </div>

            {kind === "promo" && (
              <div className="field full">
                <label>Project</label>
                <select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Auto — least recently promoted</option>
                  {projects
                    .filter((p) => p.enabled)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="field full">
              <label>{kind === "custom" ? "Brief" : kind === "joke" ? "Topic / angle (optional)" : "Angle (optional)"}</label>
              <textarea
                className="textarea"
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder={
                  kind === "custom"
                    ? "e.g. Announce that Voicefy now supports cloning from a 10-second voice note, and point people to the bot."
                    : kind === "joke"
                      ? "e.g. developers rewriting the same app in a new framework"
                      : "e.g. focus on turning a voice note into a cloned narrator for short videos"
                }
              />
              <span className="help">
                {kind === "promo"
                  ? "The AI uses the project facts from the Projects page and appends the AI disclosure automatically."
                  : kind === "joke"
                    ? "Clean, PG-13, no product pitch. The AI disclosure footer is appended."
                    : "The AI writes the post following your brief, grounded in your project facts. Disclosure footer is appended."}
              </span>
            </div>
          </div>
          <div className="inline" style={{ marginTop: 16 }}>
            <button className="btn primary" onClick={generate} disabled={generating}>
              {generating ? <span className="spin" /> : null} {generating ? "Drafting…" : body ? "Regenerate draft" : "Generate with AI"}
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                setBody("");
                setProvider("");
                setProjectName("");
              }}
              disabled={generating || !body}
            >
              Clear
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>2 · Preview &amp; send</h2>
            <div className="chips">
              {provider && <span className="badge info">drafted via {provider}</span>}
              {projectName && <span className="badge ok">{projectName}</span>}
              <span className={`badge ${over ? "bad" : "muted"}`}>{body.length} / 4096</span>
            </div>
          </div>
          <textarea
            className="textarea"
            style={{ minHeight: 250, fontSize: 14, lineHeight: 1.55 }}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Your message appears here. You can edit it freely — whatever is in this box is sent to Telegram exactly as written."
          />
          <div className="inline" style={{ marginTop: 12, justifyContent: "space-between" }}>
            <span className="help" style={{ color: "var(--dim)", fontSize: 12.5 }}>
              {chat ? (
                <>
                  Sends to <strong style={{ color: "var(--text)" }}>{chat.title || chat.chat_id}</strong>
                  {chat.can_post ? "" : " — bot can't post there right now"}
                </>
              ) : (
                "Pick a chat to send."
              )}
            </span>
            <button className="btn primary" onClick={send} disabled={sending || !body.trim() || !chatId || over}>
              {sending ? <span className="spin" /> : null} {sending ? "Sending…" : "Send to Telegram"}
            </button>
          </div>
        </div>
      </div>

      {toast.node}
    </>
  );
}
