"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, fmtRel, fmtWhen, KIND_LABEL, KIND_TONE, statusTone } from "@/lib/client";

type Activity = {
  id: number;
  created_at: string;
  kind: string;
  chat_id: string | null;
  chat_title: string | null;
  project_name: string | null;
  content: string;
  status: string;
  provider: string | null;
  triggered_by: string | null;
  meta: Record<string, unknown>;
};

export default function ActivityPage() {
  const toast = useToast();
  const [items, setItems] = useState<Activity[]>([]);
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "250" });
      if (kind) params.set("kind", kind);
      if (status) params.set("status", status);
      const res = await api<{ activity: Activity[] }>(`/api/activity?${params.toString()}`);
      setItems(res.activity);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, status]);

  useEffect(() => {
    load();
  }, [load]);

  async function clearScope(scope: "failed" | "all") {
    const msg = scope === "all" ? "Delete the ENTIRE activity log? This cannot be undone." : "Delete all failed entries?";
    if (!window.confirm(msg)) return;
    setBusy(scope);
    try {
      await api("/api/activity", { method: "DELETE", json: { scope } });
      toast.show(scope === "all" ? "Activity log cleared." : "Failed entries removed.");
      await load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <div className="sub">Every promo, joke, reply and manual send — including failures and why they failed.</div>
        </div>
        <div className="page-actions">
          <select className="select" style={{ width: 150 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            <option value="promo">Promo</option>
            <option value="joke">Joke</option>
            <option value="reply">Reply</option>
            <option value="manual">Manual</option>
          </select>
          <select className="select" style={{ width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
            <option value="dry">Dry run</option>
          </select>
          <button className="btn ghost" onClick={() => load()}>Refresh</button>
          <button className="btn ghost" onClick={() => clearScope("failed")} disabled={!!busy}>Clear failed</button>
          <button className="btn danger" onClick={() => clearScope("all")} disabled={!!busy}>Clear all</button>
        </div>
      </div>

      {!loaded ? (
        <div className="empty">Loading activity…</div>
      ) : items.length === 0 ? (
        <div className="empty">
          <strong>No activity{kind || status ? " for this filter" : " yet"}</strong>
          {kind || status ? "Try clearing the filters." : "Once the bot posts or answers something, it shows up here."}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Kind</th>
                <th>Status</th>
                <th>Chat</th>
                <th>Message</th>
                <th>Via</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div>{fmtRel(a.created_at)}</div>
                    <div className="sub">{fmtWhen(a.created_at)}</div>
                  </td>
                  <td>
                    <span className={`badge ${KIND_TONE[a.kind] || "muted"}`}>{KIND_LABEL[a.kind] || a.kind}</span>
                  </td>
                  <td>
                    <span className={`badge ${statusTone(a.status)}`}>{a.status}</span>
                    {a.status === "failed" && typeof a.meta?.error === "string" && (
                      <div className="sub" style={{ maxWidth: 200, color: "var(--bad)" }}>{String(a.meta.error)}</div>
                    )}
                  </td>
                  <td>
                    <div>{a.chat_title || "—"}</div>
                    <div className="sub mono">{a.chat_id || ""}</div>
                  </td>
                  <td>
                    <div className="msg-cell">{a.content}</div>
                    {a.meta && typeof a.meta.question === "string" && (
                      <div className="sub">asked: {String(a.meta.question).slice(0, 180)}</div>
                    )}
                  </td>
                  <td>
                    <div className="sub" style={{ color: "var(--muted)" }}>{a.provider || "—"}</div>
                    <div className="sub">{a.triggered_by || ""}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast.node}
    </>
  );
}
