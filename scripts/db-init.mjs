// Creates the herald_* tables (idempotent) and verifies the database connection.
// Usage: node scripts/db-init.mjs   (reads .env.local, then .env, then process.env)
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

for (const file of [".env.local", ".env"]) {
  const p = path.resolve(process.cwd(), file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

const raw = process.env.DATABASE_URL;
if (!raw) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
let connectionString = raw;
let ssl = { rejectUnauthorized: false };
try {
  const u = new URL(raw);
  if (u.hostname === "localhost" || u.hostname === "127.0.0.1") ssl = false;
  u.search = "";
  connectionString = u.toString();
} catch {}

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

const client = new pg.Client({ connectionString, ssl });
try {
  await client.connect();
  await client.query(SCHEMA);
  const { rows } = await client.query(
    `select (select count(*) from herald_projects) as projects, (select count(*) from herald_groups) as groups, (select count(*) from herald_activity) as activity`,
  );
  console.log("schema ok:", rows[0]);
} catch (e) {
  console.error("db-init failed:", e.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
