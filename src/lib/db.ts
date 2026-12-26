import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { SEED_PROJECTS } from "./types";

const g = globalThis as unknown as {
  __heraldPool?: Pool;
  __heraldSchema?: Promise<void>;
};

function pool(): Pool {
  if (g.__heraldPool) return g.__heraldPool;
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set");
  let connectionString = raw;
  let ssl: false | { rejectUnauthorized: boolean } = { rejectUnauthorized: false };
  try {
    const u = new URL(raw);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") ssl = false;
    u.search = "";
    connectionString = u.toString();
  } catch {
    /* keep raw */
  }
  g.__heraldPool = new Pool({
    connectionString,
    ssl,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  g.__heraldPool.on("error", (e) => console.error("[herald:pg]", e.message));
  return g.__heraldPool;
}

const SCHEMA = `
create table if not exists herald_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists herald_groups (
  chat_id text primary key,
  title text not null default '',
  username text,
  type text not null default 'supergroup',
  enabled boolean not null default false,
  replies_enabled boolean not null default true,
  can_post boolean not null default true,
  bot_is_admin boolean not null default false,
  status text not null default 'active',
  last_error text,
  added_by text,
  discovered_via text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_post_at timestamptz,
  last_reply_at timestamptz,
  next_post_at timestamptz,
  post_count integer not null default 0,
  reply_count integer not null default 0,
  notes text
);

create table if not exists herald_projects (
  id serial primary key,
  name text not null,
  tagline text not null default '',
  url text not null default '',
  bot_username text not null default '',
  description text not null default '',
  features text not null default '',
  cta text not null default '',
  keywords text not null default '',
  notes text not null default '',
  enabled boolean not null default true,
  weight integer not null default 1,
  last_promoted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists herald_activity (
  id serial primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  chat_id text,
  chat_title text,
  project_id integer,
  project_name text,
  content text not null default '',
  status text not null default 'sent',
  provider text,
  triggered_by text,
  meta jsonb not null default '{}'::jsonb
);

create index if not exists herald_activity_chat_time on herald_activity (chat_id, created_at desc);
create index if not exists herald_activity_time on herald_activity (created_at desc);
create index if not exists herald_activity_kind_time on herald_activity (kind, created_at desc);
`;

export async function ensureSchema(): Promise<void> {
  if (!g.__heraldSchema) {
    g.__heraldSchema = (async () => {
      await pool().query(SCHEMA);
      const c = await pool().connect();
      try {
        const r = await c.query<{ n: string }>("select count(*)::text as n from herald_projects");
        if (Number(r.rows[0]?.n || 0) === 0) {
          for (const p of SEED_PROJECTS) {
            await c.query(
              `insert into herald_projects (name, tagline, url, bot_username, description, features, cta, keywords, notes, enabled, weight)
               values ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,1)`,
              [
                p.name || "Untitled",
                p.tagline || "",
                p.url || "",
                p.bot_username || "",
                p.description || "",
                p.features || "",
                p.cta || "",
                p.keywords || "",
                p.notes || "",
              ],
            );
          }
        }
      } finally {
        c.release();
      }
    })().catch((e) => {
      g.__heraldSchema = undefined;
      throw e;
    });
  }
  return g.__heraldSchema;
}

export async function q<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  await ensureSchema();
  const res = await pool().query<T>(text, params as never[]);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

/** Run `fn` while holding a session-level advisory lock on a dedicated client. */
export async function withLock<T>(
  lockName: string,
  fn: () => Promise<T>,
  onBusy: () => T,
): Promise<T> {
  await ensureSchema();
  const client: PoolClient = await pool().connect();
  let locked = false;
  try {
    const r = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext($1)) as ok",
      [`herald:${lockName}`],
    );
    locked = r.rows[0]?.ok === true;
    if (!locked) return onBusy();
    return await fn();
  } finally {
    if (locked) {
      await client
        .query("select pg_advisory_unlock(hashtext($1))", [`herald:${lockName}`])
        .catch(() => {});
    }
    client.release();
  }
}
