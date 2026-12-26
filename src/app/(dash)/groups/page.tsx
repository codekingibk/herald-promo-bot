"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, fmtRel, fmtWhen } from "@/lib/client";

type Group = {
  chat_id: string;
  title: string;
  username: string | null;
  type: string;
  enabled: boolean;
  replies_enabled: boolean;
  can_post: boolean;
  bot_is_admin: boolean;
  status: string;
  last_error: string | null;
  added_by: string | null;
  discovered_via: string | null;
  last_post_at: string | null;
  last_reply_at: string | null;
  next_post_at: string | null;
  post_count: number;
  reply_count: number;
  updated_at: string;
};

function replaceGroup(list: Group[], g: Group): Group[] {
  const exists = list.some((x) => x.chat_id === g.chat_id);
  const next = exists ? list.map((x) => (x.chat_id === g.chat_id ? g : x)) : [g, ...list];
  return next.sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.updated_at.localeCompare(a.updated_at));
}

function statusBadge(g: Group) {
  if (g.status === "removed") return <span className="badge muted">Removed</span>;
  if (g.status === "restricted") return <span className="badge bad">Restricted</span>;
  if (g.status === "pending") return <span className="badge warn">Pending approval</span>;
  return <span className="badge ok">Can post</span>;
}

export default function GroupsPage() {
  const toast = useToast();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [addValue, setAddValue] = useState("");
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [groupLink, setGroupLink] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api<{ groups: Group[] }>("/api/groups");
      setGroups(res.groups);
      setError("");
      api<{ bot: { groupLink?: string | null } }>("/api/stats")
        .then((s) => setGroupLink(s.bot.groupLink || ""))
        .catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(action: string, payload: Record<string, unknown>, busyKey: string): Promise<Record<string, unknown> | null> {
    setBusy(busyKey);
    try {
      return await api<Record<string, unknown>>("/api/groups", { json: { action, ...payload } });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
      return null;
    } finally {
      setBusy("");
    }
  }

  async function add() {
    const raw = addValue.trim();
    if (!raw) return;
    const res = await act("add", { chatId: raw }, "add");
    if (res?.group) {
      const g = res.group as Group;
      setGroups((list) => replaceGroup(list, g));
      setAddValue("");
      toast.show(
        `Added "${g.title || g.chat_id}" — ${g.can_post ? "bot can post here" : `bot can't post yet: ${g.last_error || "no permission"}`}`,
        g.can_post ? "ok" : "err",
      );
    }
  }

  async function refresh(g: Group) {
    const res = await act("refresh", { chatId: g.chat_id }, `rf-${g.chat_id}`);
    if (res?.group) {
      const fresh = res.group as Group;
      setGroups((list) => replaceGroup(list, fresh));
      toast.show(
        `${fresh.title || fresh.chat_id}: ${fresh.can_post ? "can post" : `cannot post — ${fresh.last_error || "no permission"}`}`,
        fresh.can_post ? "ok" : "err",
      );
    }
  }

  async function refreshAll() {
    const res = await act("refresh_all", {}, "all");
    if (res?.groups) {
      setGroups(res.groups as Group[]);
      toast.show("Permissions refreshed for every group.");
    }
  }

  async function toggleEnabled(g: Group, enabled: boolean) {
    const res = await act("toggle_enabled", { chatId: g.chat_id, enabled }, `en-${g.chat_id}`);
    if (res?.group) {
      setGroups((list) => replaceGroup(list, res.group as Group));
      toast.show(enabled ? `Posting enabled for "${g.title || g.chat_id}" — first post in a few minutes.` : `Posting paused for "${g.title || g.chat_id}".`);
    } else {
      load();
    }
  }

  async function approveAll() {
    setBusy("approve");
    try {
      const res = await api<{ groups: Group[]; approved: number; skipped: number }>("/api/groups", {
        json: { action: "approve_pending" },
      });
      setGroups(res.groups);
      toast.show(`Approved ${res.approved} pending group(s)${res.skipped ? `, ${res.skipped} skipped (no posting permission)` : ""}. First posts go out in a few minutes.`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy("");
    }
  }

  async function toggleReplies(g: Group, enabled: boolean) {
    const res = await act("toggle_replies", { chatId: g.chat_id, enabled }, `rp-${g.chat_id}`);
    if (res?.group) {
      setGroups((list) => replaceGroup(list, res.group as Group));
    }
  }

  async function testPost(g: Group) {
    setBusy(`tp-${g.chat_id}`);
    try {
      const res = await api<{ outcome: { ok: boolean; kind: string; project?: string; status: string; error?: string; provider?: string } }>(
        "/api/groups",
        { json: { action: "test_post", chatId: g.chat_id } },
      );
      const o = res.outcome;
      toast.show(`Sent a ${o.kind}${o.project ? ` for ${o.project}` : ""} to "${g.title || g.chat_id}" (${o.status}${o.provider ? `, ${o.provider}` : ""}).`);
      load();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : String(e), "err");
      load();
    } finally {
      setBusy("");
    }
  }

  async function remove(g: Group) {
    if (!window.confirm(`Remove "${g.title || g.chat_id}" from the dashboard? (This does not kick the bot from the group.)`)) return;
    const res = await act("delete", { chatId: g.chat_id }, `rm-${g.chat_id}`);
    if (res) {
      setGroups((list) => list.filter((x) => x.chat_id !== g.chat_id));
      toast.show("Removed.");
    }
  }

  const pendingCount = groups.filter((g) => g.status === "pending").length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Groups</h1>
          <div className="sub">
            The bot never joins or gets added to chats by itself. Add it only to the chats you want with <strong>Add bot to a group</strong>,
            then approve them. Every new chat lands as <span className="badge warn">Pending approval</span> — posting and replies stay off
            until you switch it on here. Bulk-approve once you&apos;re done adding.
          </div>
        </div>
        <div className="page-actions">
          {groupLink && (
            <a className="btn primary" href={groupLink} target="_blank" rel="noreferrer">
              Add bot to a group
            </a>
          )}
          {pendingCount > 0 && (
            <button className="btn" onClick={approveAll} disabled={busy === "approve"}>
              {busy === "approve" ? <span className="spin" /> : null} Approve all pending ({pendingCount})
            </button>
          )}
          <button className="btn ghost" onClick={refreshAll} disabled={busy === "all"}>
            {busy === "all" ? <span className="spin" /> : null} Refresh permissions
          </button>
        </div>
      </div>

      <div className="card tight" style={{ marginBottom: 14 }}>
        <div className="inline">
          <input
            className="input"
            style={{ maxWidth: 340 }}
            placeholder="Add by chat id (-100…) or @groupusername"
            value={addValue}
            onChange={(e) => setAddValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
          />
          <button className="btn primary" onClick={add} disabled={busy === "add" || !addValue.trim()}>
            {busy === "add" ? <span className="spin" /> : null} Check &amp; add
          </button>
          <span className="sub" style={{ color: "var(--dim)", fontSize: 12.5 }}>
            Optional: register a chat the bot is already in (shows as Pending approval). The bot can&apos;t see chats it isn&apos;t a
            member of.
          </span>
        </div>
      </div>

      {error && <div className="banner bad"><div>{error}</div></div>}

      {!loaded ? (
        <div className="empty">Loading groups…</div>
      ) : groups.length === 0 ? (
        <div className="empty">
          <strong>No groups yet</strong>
          Hit <em>Add bot to a group</em> and pick a chat. It shows up here as Pending approval — posting never starts on its own.
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Group</th>
                <th>Access</th>
                <th>Posting</th>
                <th>Replies</th>
                <th>Last post</th>
                <th>Next post</th>
                <th className="th-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.chat_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{g.title || "(untitled chat)"}</div>
                    <div className="sub mono">
                      {g.chat_id}
                      {g.username ? ` · @${g.username}` : ""} · {g.type}
                    </div>
                    {g.added_by && <div className="sub">added by {g.added_by}</div>}
                  </td>
                  <td>
                    <div className="chips">
                      {statusBadge(g)}
                      {g.bot_is_admin && <span className="badge info">admin</span>}
                    </div>
                    {!g.can_post && g.last_error && (
                      <div className="sub" style={{ maxWidth: 230 }}>{g.last_error}</div>
                    )}
                  </td>
                  <td>
                    <label className="toggle" title={g.can_post ? "Autonomous posts in this group" : "Fix access first"}>
                      <input
                        type="checkbox"
                        checked={g.enabled}
                        disabled={busy === `en-${g.chat_id}` || (!g.can_post && !g.enabled) || g.status === "removed"}
                        onChange={(e) => toggleEnabled(g, e.target.checked)}
                      />
                      <span />
                    </label>
                  </td>
                  <td>
                    <label className="toggle" title="Answer when someone tags the bot or replies to it">
                      <input
                        type="checkbox"
                        checked={g.replies_enabled}
                        disabled={busy === `rp-${g.chat_id}` || g.status === "removed"}
                        onChange={(e) => toggleReplies(g, e.target.checked)}
                      />
                      <span />
                    </label>
                  </td>
                  <td>
                    <div>{g.last_post_at ? fmtRel(g.last_post_at) : "never"}</div>
                    <div className="sub">
                      {g.post_count} posts · {g.reply_count} replies
                    </div>
                  </td>
                  <td>
                    {g.enabled && g.next_post_at ? (
                      <>
                        <div>{fmtRel(g.next_post_at)}</div>
                        <div className="sub">{fmtWhen(g.next_post_at)}</div>
                      </>
                    ) : (
                      <span className="sub">{g.enabled ? "next tick" : "off"}</span>
                    )}
                  </td>
                  <td className="actions">
                    <button className="btn sm ghost" onClick={() => refresh(g)} disabled={busy === `rf-${g.chat_id}`} title="Re-check posting permission with Telegram">
                      {busy === `rf-${g.chat_id}` ? <span className="spin" /> : null} Refresh
                    </button>
                    <button className="btn sm" onClick={() => testPost(g)} disabled={busy === `tp-${g.chat_id}` || !g.can_post} title="Send an AI promo post right now">
                      {busy === `tp-${g.chat_id}` ? <span className="spin" /> : null} Test post
                    </button>
                    <button className="btn sm danger" onClick={() => remove(g)} disabled={busy === `rm-${g.chat_id}`}>
                      Remove
                    </button>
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
