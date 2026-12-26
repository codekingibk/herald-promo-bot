import { one, q } from "./db";
import {
  defaultSettings,
  SEED_PROJECTS,
  type Activity,
  type Group,
  type Project,
  type Settings,
} from "./types";

/* ----------------------------- settings ----------------------------- */

export async function getSettings(): Promise<Settings> {
  const def = defaultSettings();
  const row = await one<{ value: Partial<Settings> }>(
    "select value from herald_state where key = 'settings'",
  );
  return { ...def, ...(row?.value ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings();
  const next: Settings = { ...cur, ...patch };
  await q(
    `insert into herald_state (key, value, updated_at) values ('settings', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(next)],
  );
  return next;
}

/* ------------------------------- state ------------------------------ */

export async function getState<T = unknown>(key: string): Promise<T | null> {
  const row = await one<{ value: T }>("select value from herald_state where key = $1", [key]);
  return row ? row.value : null;
}

export async function setState(key: string, value: unknown): Promise<void> {
  await q(
    `insert into herald_state (key, value, updated_at) values ($1, $2::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

/** Insert-once helper for update dedupe. Returns true if this key is new. */
export async function claimOnce(key: string): Promise<boolean> {
  const rows = await q(
    `insert into herald_state (key, value) values ($1, '{"t":true}'::jsonb)
     on conflict (key) do nothing returning key`,
    [key],
  );
  return rows.length > 0;
}

/* ------------------------------ projects ---------------------------- */

export async function listProjects(): Promise<Project[]> {
  return q<Project>("select * from herald_projects order by id asc");
}

export async function seedProjectsIfEmpty(): Promise<void> {
  const row = await one<{ n: string }>("select count(*)::text as n from herald_projects");
  if (row && Number(row.n) > 0) return;
  for (const p of SEED_PROJECTS) {
    await createProject(p);
  }
}

export async function createProject(input: Partial<Project>): Promise<Project> {
  const row = await one<Project>(
    `insert into herald_projects (name, tagline, url, bot_username, description, features, cta, keywords, notes, enabled, weight)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
    [
      (input.name || "Untitled").trim(),
      input.tagline || "",
      input.url || "",
      input.bot_username || "",
      input.description || "",
      input.features || "",
      input.cta || "",
      input.keywords || "",
      input.notes || "",
      input.enabled !== false,
      Math.max(1, Math.min(10, Number(input.weight) || 1)),
    ],
  );
  return row!;
}

const PROJECT_FIELDS = [
  "name",
  "tagline",
  "url",
  "bot_username",
  "description",
  "features",
  "cta",
  "keywords",
  "notes",
  "enabled",
  "weight",
] as const;

export async function updateProject(id: number, patch: Partial<Project>): Promise<Project | null> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const f of PROJECT_FIELDS) {
    if (patch[f] === undefined) continue;
    let val: unknown = patch[f];
    if (f === "weight") val = Math.max(1, Math.min(10, Number(val) || 1));
    if (f === "enabled") val = Boolean(val);
    params.push(val);
    sets.push(`${f} = $${params.length}`);
  }
  if (!sets.length) return one<Project>("select * from herald_projects where id = $1", [id]);
  return one<Project>(
    `update herald_projects set ${sets.join(", ")}, updated_at = now() where id = $1 returning *`,
    params,
  );
}

export async function deleteProject(id: number): Promise<void> {
  await q("delete from herald_projects where id = $1", [id]);
}

/*
 * Weighted pick: the longer a project has gone unpromoted, the more it is likely to be
 * picked; `weight` scales that. New projects (never promoted) get a head start.
 */
export async function pickProject(): Promise<Project | null> {
  const projects = (await listProjects()).filter((p) => p.enabled);
  if (!projects.length) return null;
  const now = Date.now();
  const scored = projects.map((p) => {
    const last = p.last_promoted_at ? new Date(p.last_promoted_at).getTime() : now - 8 * 3600_000;
    const hours = Math.max(1, (now - last) / 3600_000);
    return { p, score: hours * Math.max(1, p.weight) };
  });
  const total = scored.reduce((a, s) => a + s.score, 0);
  let r = Math.random() * total;
  for (const s of scored) {
    r -= s.score;
    if (r <= 0) return s.p;
  }
  return scored[scored.length - 1].p;
}

/* ------------------------------- groups ----------------------------- */

export async function listGroups(): Promise<Group[]> {
  return q<Group>("select * from herald_groups order by enabled desc, updated_at desc");
}

export async function getGroup(chatId: string): Promise<Group | null> {
  return one<Group>("select * from herald_groups where chat_id = $1", [String(chatId)]);
}

export type GroupUpsert = {
  chat_id: string;
  title?: string;
  username?: string | null;
  type?: string;
  added_by?: string | null;
  discovered_via?: string;
  enabled?: boolean;
  replies_enabled?: boolean;
  can_post?: boolean;
  bot_is_admin?: boolean;
  status?: string;
  last_error?: string | null;
};

export async function upsertGroup(g: GroupUpsert): Promise<Group> {
  const existing = await getGroup(g.chat_id);
  if (!existing) {
    const row = await one<Group>(
      `insert into herald_groups (chat_id, title, username, type, enabled, replies_enabled, can_post, bot_is_admin, status, added_by, discovered_via, last_error)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [
        String(g.chat_id),
        g.title ?? "",
        g.username ?? null,
        g.type ?? "supergroup",
        g.enabled ?? false,
        g.replies_enabled ?? true,
        g.can_post ?? true,
        g.bot_is_admin ?? false,
        g.status ?? "active",
        g.added_by ?? null,
        g.discovered_via ?? "webhook",
        g.last_error ?? null,
      ],
    );
    return row!;
  }
  const sets: string[] = [];
  const params: unknown[] = [String(g.chat_id)];
  const put = (col: string, val: unknown, guard?: boolean) => {
    if (val === undefined) return;
    if (guard && val === null) return;
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  };
  put("title", g.title || undefined);
  put("username", g.username === undefined ? undefined : g.username);
  put("type", g.type);
  put("enabled", g.enabled);
  put("replies_enabled", g.replies_enabled);
  put("can_post", g.can_post);
  put("bot_is_admin", g.bot_is_admin);
  put("status", g.status);
  put("added_by", g.added_by);
  put("discovered_via", g.discovered_via);
  put("last_error", g.last_error);
  sets.push("updated_at = now()");
  const row = await one<Group>(
    `update herald_groups set ${sets.join(", ")} where chat_id = $1 returning *`,
    params,
  );
  return row!;
}

export async function updateGroup(chatId: string, patch: Partial<Group>): Promise<Group | null> {
  const allowed = [
    "enabled",
    "replies_enabled",
    "can_post",
    "bot_is_admin",
    "status",
    "last_error",
    "notes",
    "title",
    "username",
    "next_post_at",
    "last_post_at",
    "last_reply_at",
  ] as const;
  const sets: string[] = [];
  const params: unknown[] = [String(chatId)];
  for (const f of allowed) {
    if (patch[f] === undefined) continue;
    params.push(patch[f]);
    sets.push(`${f} = $${params.length}`);
  }
  if (!sets.length) return getGroup(chatId);
  sets.push("updated_at = now()");
  return one<Group>(
    `update herald_groups set ${sets.join(", ")} where chat_id = $1 returning *`,
    params,
  );
}

export async function deleteGroup(chatId: string): Promise<void> {
  await q("delete from herald_groups where chat_id = $1", [String(chatId)]);
}

export async function recordPost(
  chatId: string,
  nextPostAt: string | null,
  projectId: number | null,
): Promise<void> {
  await q(
    `update herald_groups
     set last_post_at = now(), post_count = post_count + 1, next_post_at = $2, updated_at = now()
     where chat_id = $1`,
    [chatId, nextPostAt],
  );
  if (projectId) {
    await q("update herald_projects set last_promoted_at = now() where id = $1", [projectId]);
  }
}

export async function recordReply(chatId: string): Promise<void> {
  await q(
    `update herald_groups
     set last_reply_at = now(), reply_count = reply_count + 1, updated_at = now()
     where chat_id = $1`,
    [chatId],
  );
}

/* ------------------------------ activity ---------------------------- */

export async function logActivity(a: {
  kind: string;
  chat_id?: string | null;
  chat_title?: string | null;
  project_id?: number | null;
  project_name?: string | null;
  content: string;
  status?: string;
  provider?: string | null;
  triggered_by?: string | null;
  meta?: Record<string, unknown>;
}): Promise<Activity> {
  const row = await one<Activity>(
    `insert into herald_activity (kind, chat_id, chat_title, project_id, project_name, content, status, provider, triggered_by, meta)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) returning *`,
    [
      a.kind,
      a.chat_id ?? null,
      a.chat_title ?? null,
      a.project_id ?? null,
      a.project_name ?? null,
      a.content,
      a.status ?? "sent",
      a.provider ?? null,
      a.triggered_by ?? null,
      JSON.stringify(a.meta ?? {}),
    ],
  );
  return row!;
}

export async function listActivity(opts?: {
  limit?: number;
  kind?: string;
  status?: string;
  chatId?: string;
}): Promise<Activity[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts?.kind) {
    params.push(opts.kind);
    where.push(`kind = $${params.length}`);
  }
  if (opts?.status) {
    params.push(opts.status);
    where.push(`status = $${params.length}`);
  }
  if (opts?.chatId) {
    params.push(opts.chatId);
    where.push(`chat_id = $${params.length}`);
  }
  params.push(Math.min(500, Math.max(1, opts?.limit ?? 100)));
  return q<Activity>(
    `select * from herald_activity ${where.length ? "where " + where.join(" and ") : ""}
     order by created_at desc limit $${params.length}`,
    params,
  );
}

const POST_KINDS = "('promo','joke','manual')";

export async function countPosts(opts: { chatId?: string; hours: number; statuses?: string }): Promise<number> {
  const params: unknown[] = [];
  let sql = `select count(*)::int as n from herald_activity where kind in ${POST_KINDS} and status = 'sent' and created_at > now() - ($1 || ' hours')::interval`;
  params.push(String(opts.hours));
  if (opts.chatId) {
    params.push(String(opts.chatId));
    sql += ` and chat_id = $${params.length}`;
  }
  const row = await one<{ n: number }>(sql, params);
  return row?.n ?? 0;
}

export async function countReplies(opts: { chatId?: string; hours: number }): Promise<number> {
  const params: unknown[] = [String(opts.hours)];
  let sql = `select count(*)::int as n from herald_activity where kind = 'reply' and status = 'sent' and created_at > now() - ($1 || ' hours')::interval`;
  if (opts.chatId) {
    params.push(String(opts.chatId));
    sql += ` and chat_id = $${params.length}`;
  }
  const row = await one<{ n: number }>(sql, params);
  return row?.n ?? 0;
}

export async function recentPostsForMemory(limit: number): Promise<string[]> {
  const rows = await q<{ content: string }>(
    `select content from herald_activity where kind in ${POST_KINDS} and status = 'sent' order by created_at desc limit $1`,
    [Math.max(0, Math.min(30, limit))],
  );
  return rows.map((r) => r.content);
}

export async function groupRecentActivity(chatId: string, limit = 6): Promise<Activity[]> {
  return q<Activity>(
    "select * from herald_activity where chat_id = $1 order by created_at desc limit $2",
    [String(chatId), limit],
  );
}

/* ---------------------------- seed helpers -------------------------- */

export async function ensureInitialData(): Promise<void> {
  await seedProjectsIfEmpty();
}
