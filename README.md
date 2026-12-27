# Herald — autonomous Telegram promo bot + web console

Herald is a Telegram bot that markets **@IBUKUNHASBIGBALLS**' projects (Voicefy, TeleBot Creator, …) inside groups you choose, answers questions **only when tagged**, drops an occasional joke, is openly labelled as an AI assistant, and never spams. The **dashboard runs on Vercel** (Next.js App Router) while the **bot backend — Telegram webhook + scheduler — runs on Render** (Node web service), both backed by the same **Neon Postgres** tables (`herald_*`). The bot never adds itself to or auto-joins any chat: every group you add it to sits in `Pending approval` until you enable it in the dashboard.

## What it does

- **Autonomous promo posts** — every approved/enabled group gets a post on its own jittered schedule (default ≈ every 6 h, max 3/group/day, max 12/day overall, random 25 % chance of a joke instead of a promo). Projects are picked weighted by how long they've gone unpromoted, and the AI sees the last 8 posts so it doesn't repeat itself.
- **Answers only when tagged** — in groups it replies **only** when someone @mentions the bot or replies to one of its messages. No eavesdropping on normal chat. Replies are rate-limited: 20 s cooldown per group, 25/group/day, 40/hour overall.
- **Jokes & meme-style captions** — short, original, clean, generated with the same AI; no product pitch, no links.
- **Clear AI disclosure** — the bot's Telegram bio says it's an AI assistant for @IBUKUNHASBIGBALLS (not him). Every autonomous post ends with the configurable footer `🤖 I'm Herald, an AI assistant posting on behalf of @IBUKUNHASBIGBALLS — not @IBUKUNHASBIGBALLS typing.` Replies disclose on the first reply per chat by default (configurable: always / first per chat / only when asked). The model is instructed never to claim to be human or to write the footer itself.
- **You choose the groups — nothing turns on by itself** — the bot never joins or adds itself anywhere. Use **Groups → Add bot to a group** (`t.me/<bot>?startgroup=true&admin=post_messages+edit_messages+delete_messages`) to pick which chats get it. Every newly added chat (whether added by you or anyone else) is stored as `Pending approval` with posting **off** and replies silent; enable groups individually or hit **Approve all pending**. The default `autoEnableOwnerAddedGroups` setting is **off** — flip it in Settings only if you want groups *you* add to start posting immediately.
- **Finds groups & checks if it can post** — every chat the bot is in is registered via Telegram's `my_chat_member` / `message` / `channel_post` updates. Telegram's `getChat` + `getChatMember` are queried to decide whether the bot may send messages (admin in a muted group counts; channel needs post rights). Failed sends with 403 automatically flip the group to `Restricted` with the reason.
- **Web dashboard** — overview with live stats and manual controls, groups with permission refresh / test post / toggles, projects CRUD (grounding facts), compose (AI draft → edit → send), activity log, settings. Password-protected with a signed HttpOnly cookie.
- **Owner DM commands** — `/status`, `/pause`, `/resume`, `/post`, `/tick`, `/help`.
- **Free AI, no key required** — default provider **Auto**: **QasimDev API** (`https://api.qasimdev.dpdns.org`, free key `qasim-dev`, no signup) first, then **Groq** / **Google Gemini** if their keys are set, then **Pollinations** (`text.pollinations.ai`, anonymous, 1 request / 45 s per network) as the last-resort fallback. QasimDev routes tried in order: `/api/openrouter/chat` (Qwen 2.5 Coder 32B), `/api/kimi/ai`, `/api/gemini/chat` (Gemini Flash; stateless, no `sessionId`). Because its free models are weaker on long prompts, Herald sends QasimDev compact ~1k-char prompts built per task (`buildQasimPromoPrompt`, `buildQasimJokePrompt`, `buildQasimReplyPrompt`, `buildQasimCustomPrompt`) while Groq/Gemini/Pollinations still get the full system+user messages. If every provider fails, deterministic fallback copy is used for posts (replies fall back to a project list) so the bot never goes silent.

## Architecture

| Layer | Technology | Host |
| --- | --- | --- |
| Console + dashboard API | Next.js 16 (App Router, TypeScript, plain CSS) | Vercel |
| Bot backend | Node 20.20.0 web service, Docker image `ghcr.io/codekingibk/herald-promo-bot:latest` built by GitHub Actions (`src/server.ts` → `dist/server.cjs`) | Render image service `herald-backend`, free plan, `https://herald-backend-cuh1.onrender.com` |
| Telegram webhook | `POST /api/telegram/webhook` (secret-token header) | Render |
| Scheduler | `GET/POST /api/cron/tick` (Bearer `CRON_SECRET` or `?key=`) + internal interval | Render (+ external cron-job.org ping) |
| Dashboard triggers | `POST /api/tick`, `GET/POST /api/cron/tick` → proxy to Render when `BOT_BACKEND_URL` is set | Vercel → Render |
| State | Postgres tables `herald_*` (auto-created, seeded with Voicefy + TeleBot Creator) | Neon |
| AI | QasimDev (free) → optional Groq / Gemini → Pollinations | HTTPS |
| Analytics | `@vercel/analytics` + `@vercel/speed-insights` (production only) | Vercel |

```
src/server.ts               Render backend: health, webhook, tick/cron endpoints, internal scheduler
src/lib/db.ts               pg pool, schema + seed, advisory lock
src/lib/store.ts            settings, groups, projects, activity, state helpers
src/lib/telegram.ts         Bot API wrapper, dry-run, permission checks
src/lib/ai.ts               QasimDev multi-route client, compact prompts, provider chain, fallbacks
src/lib/core.ts             tick engine, webhook update handling, reply logic, pending-group gate
src/app/api/...             auth, stats, groups, projects, activity, settings, compose, tick, cron, webhook, telegram setup, ai test
src/app/(dash)/...          dashboard pages (overview, groups, projects, compose, activity, settings)
src/app/privacy/page.tsx    public privacy policy
scripts/build-server.mjs    esbuild bundle of src/server.ts → dist/server.cjs (pg external)
scripts/telegram-setup.mjs  CLI: setWebhook + bot profile + commands
scripts/db-init.mjs         optional schema bootstrap
```

Build: `.github/workflows/docker-publish.yml` runs on every push to `main` (except README-only changes), builds `Dockerfile` (`node:20.20.0-alpine`, `npm install`, `npm run build:server`, `npm prune --omit=dev`), pushes `ghcr.io/codekingibk/herald-promo-bot:latest` + `:<sha>` to GHCR, and triggers a Render deploy via the repo's `RENDER_API_KEY` / `RENDER_SERVICE_ID` Actions secrets. The container starts `node dist/server.cjs` on `PORT` (default 10000, Render's `PORT` env is honoured) and the Render health check hits `GET /api/health`.

Backend routes:

- `GET /`, `GET /health` — status JSON (bot, webhook, DB flag, AI keys, scheduler interval, last tick)
- `GET /api/health` — instant `{ ok: true }` liveness probe (Render health check path)
- `POST /api/telegram/webhook` (alias `/telegram/webhook`) — verifies `X-Telegram-Bot-Api-Secret-Token`, acks 200 immediately, processes in background (`?sync=1` waits and returns the outcome for debugging)
- `POST /api/tick` — dashboard-triggered tick, requires `Authorization: Bearer CRON_SECRET` (or `?key=` / `X-Cron-Secret`), body `{ force?: boolean }`
- `GET|POST /api/cron/tick` — scheduler tick, same auth (`?key=CRON_SECRET`); returns `{ ok, skipped?, result }`
- Internal `setInterval` tick every `TICK_INTERVAL_MS` (default 300000 ms = 5 min), first run after `INITIAL_TICK_DELAY_MS` (default 20 s); `SIGTERM`/`SIGINT` shut down cleanly.

Vercel proxies `/api/tick` and `/api/cron/tick` to `${BOT_BACKEND_URL}/api/tick` and `${BOT_BACKEND_URL}/api/cron/tick?key=...` when `BOT_BACKEND_URL` is set and never falls back to a local tick on proxy failure (the dashboard shows the error). `/api/telegram/setup` sets the webhook to `body.baseUrl || BOT_BACKEND_URL || NEXT_PUBLIC_SITE_URL || request origin`.

## Environment variables

Set these on **Render (herald-backend)** and **Vercel (herald-promo-bot)**. Both need `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`, `QASIM_API_KEY`, `QASIM_BASE_URL`, and the owner/bot identity; Vercel additionally needs `DASHBOARD_PASSWORD`, `SESSION_SECRET`, `NEXT_PUBLIC_SITE_URL`, and `BOT_BACKEND_URL`. Render needs `TICK_INTERVAL_MS`, `NODE_VERSION=20.20.0`, `NODE_ENV=production` and must **not** have `TELEGRAM_DRY_RUN`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | yes | Bot token from @BotFather (`herald0Bot`) |
| `TELEGRAM_WEBHOOK_SECRET` | yes | Random string ≥16 chars; Telegram sends it as `X-Telegram-Bot-Api-Secret-Token` |
| `CRON_SECRET` | yes | Random string; protects `/api/cron/tick` and `/api/tick` |
| `DASHBOARD_PASSWORD` | Vercel yes | Dashboard login password |
| `SESSION_SECRET` | no | Separate cookie-signing secret (defaults to `DASHBOARD_PASSWORD`) |
| `DATABASE_URL` | yes | Postgres connection string (Neon; shared by Vercel and Render) |
| `BOT_BACKEND_URL` | Vercel yes | Render backend URL: `https://herald-backend-cuh1.onrender.com` |
| `NEXT_PUBLIC_SITE_URL` | Vercel no | Public dashboard URL, e.g. `https://herald-promo-bot.vercel.app` (sitemap, fallback webhook base) |
| `OWNER_TELEGRAM_ID` | no | Defaults to `7793926320` |
| `OWNER_USERNAME` | no | Defaults to `IBUKUNHASBIGBALLS` |
| `BOT_NAME` | no | Defaults to `Herald` |
| `QASIM_API_KEY` | no | Defaults to `qasim-dev` (free QasimDev key) |
| `QASIM_BASE_URL` | no | Defaults to `https://api.qasimdev.dpdns.org` |
| `QASIM_PATH` | no | Override single QasimDev route path (e.g. `/api/kimi/ai`) |
| `GROQ_API_KEY`, `GROQ_MODEL` | no | Free Groq tier; model default `llama-3.3-70b-versatile` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | no | Free Google AI Studio tier; model default `gemini-2.5-flash` |
| `POLLINATIONS_MODEL`, `POLLINATIONS_API_KEY` | no | Model default `openai`; key (from enter.pollinations.ai) lifts the anonymous 1 req/45 s limit |
| `TICK_INTERVAL_MS` | Render no | Internal scheduler interval in ms (default `300000` = 5 min) |
| `INITIAL_TICK_DELAY_MS` | Render no | Delay before the first internal tick (default `20000`) |
| `TELEGRAM_DRY_RUN` | no | `1` = never call Telegram (local UI tests only; must be unset in production) |

Copy `.env.example` to `.env.local` for local dev.

## Setup

1. **Env** — set the variables above in Vercel (Project → Settings → Environment Variables) and Render (herald-backend → Environment), then redeploy both.
2. **Connect the bot** — open the dashboard → **Settings → Connect bot**. It calls `setWebhook` on the Render URL (`https://herald-backend-cuh1.onrender.com/api/telegram/webhook`, with secret token, `drop_pending_updates`, and `allowed_updates = message, channel_post, my_chat_member`), sets the bot bio/description (AI disclosure) and command menus. CLI equivalent: `BOT_BACKEND_URL=https://herald-backend-cuh1.onrender.com node scripts/telegram-setup.mjs`.
3. **Add the bot only to groups you want** — on **Groups**, hit **Add bot to a group** and pick the chats. Each new chat appears as `Pending approval`; nothing posts and no replies fire until you approve it (toggle posting, or **Approve all pending (N)**). First posts then go out 2–20 min later. If you want groups *you* add to self-enable, flip “When you add the bot to a group” in Settings.
4. **Heartbeat** — the Render backend has its own 5-minute interval while awake, and free Render web services sleep after ~15 min without traffic. Point a free job at [cron-job.org](https://cron-job.org) to `https://herald-backend-cuh1.onrender.com/api/cron/tick?key=<CRON_SECRET>` every 5 minutes; that both wakes the instance and runs the tick. Vercel Cron (once a day on Hobby) also forwards to the Render endpoint. The tick is idempotent and only posts to groups whose `next_post_at` is due; a Postgres advisory lock prevents overlapping ticks from double-posting. Manual alternatives: the **Run scheduler now / Force a promo post** buttons on the overview, or `/tick`, `/post` in DM as owner.
5. **Tune** — Settings (interval, caps, joke ratio, quiet hours, tone, disclosure), Projects (facts the AI may use), Groups (toggles, test post).

## How a tick works

1. Skip if auto-posting is paused, inside quiet hours (default 00:00–07:00 Africa/Lagos) or the global 24 h cap is reached (unless forced).
2. Pick due groups (`enabled && can_post && status='active' && next_post_at <= now()`), at most `maxPostsPerTick` (default 2). Newly approved groups get a first post 2–20 min after approval.
3. Per group: skip if the group's 24 h cap is hit (push 2 h). Roll `jokeRatio` → joke or promo. For promo pick a project weighted by time-since-last-promotion × weight.
4. Generate with AI (compact QasimDev prompt when QasimDev is used, full messages for the other providers, or fallback copy), append the disclosure footer, send via `sendMessage`.
5. On success: log activity, bump counters, schedule the next post at `interval × (1 ± jitter)` and mark the project promoted. On failure: log the error; 403/forbidden → mark the group `Restricted` / `can_post = false`; otherwise retry in 45 min.

## Reply rules

- Trigger: `@herald0Bot` anywhere in the message/caption, **or** a reply to a message the bot sent. Nothing else in a group is answered (service messages and other bots are ignored).
- Guards: replies enabled (global + per-group), group not `pending` / `removed`, cooldown, per-group 24 h cap, global hourly cap. Skipped silently.
- Context: the last 12 non-command messages of that group are kept in `herald_state` (`ctx:<chatId>`) and passed to the AI, plus the triggering message.
- `/projects` and `/help` return deterministic text. Everything else is generated from the Projects facts; if the AI is down, a deterministic fallback answers with the project list.
- Private DMs: the owner gets `/status /pause /resume /post /tick`; strangers get AI answers rate-limited to 6/hour per user.
- Duplicate updates are ignored via `herald_state` keys `upd:<update_id>`.

## Dashboard

- **Overview** (`/`) — posting status, group/post/reply counters, AI chain status, Render backend + webhook health, manual tick / force post / test AI, recent activity.
- **Groups** (`/groups`) — **Add bot to a group** link, **Approve all pending (N)** bulk button, add by chat id or `@username`, status badges (`Can post` / `Restricted` / `Pending approval` / `Removed` + `admin`), posting & replies toggles, next/last post, permission refresh (single/all), test post (sends a real AI promo), remove.
- **Projects** (`/projects`) — CRUD grounded project facts, weight 1–10, enable/disable. Seeded with Voicefy and TeleBot Creator.
- **Compose** (`/compose`) — promo / joke / custom drafts, choose group and project, angle hint, editable preview, send.
- **Activity** (`/activity`) — filter by kind/status, failures show the Telegram error, clear failed or all.
- **Settings** (`/settings`) — connection + webhook setup, identity & disclosure, AI provider (Auto / QasimDev / Pollinations / Groq / Gemini), posting schedule & quiet hours, reply guardrails.
- **Privacy** (`/privacy`) — public policy page covering stored data, AI processing (QasimDev/Pollinations/Groq/Gemini), Render hosting and analytics.

## Local development

```bash
npm install
# .env.local: DATABASE_URL, DASHBOARD_PASSWORD, TELEGRAM_DRY_RUN=1 (optional: CRON_SECRET, TELEGRAM_WEBHOOK_SECRET)
npm run db:init        # optional — the app creates herald_* tables and seeds projects on first query
npm run dev            # dashboard on http://localhost:3100
npm run build-server   # bundle the Render backend → dist/server.cjs
npm run start:backend  # run the backend locally on http://localhost:10000 (PORT to override)
npm run build && npm start
```

With `TELEGRAM_DRY_RUN=1` no Telegram calls are made: posts/replies are generated and logged with status `dry`. To test the webhook locally without Telegram, POST a fake update to `http://localhost:10000/api/telegram/webhook?sync=1` with the `X-Telegram-Bot-Api-Secret-Token` header.

## Limits worth knowing

- A bot can only be in groups it was added to; Telegram offers no way to "scan" groups it isn't in, and Herald never joins/adds itself anywhere.
- Free Render web services spin down after ~15 minutes without HTTP traffic; a 5-minute cron-job.org ping on `/api/cron/tick?key=...` keeps it awake and drives the schedule. Cold starts take ~30–60 s.
- The telegram secret header and cron secret are the only auth on those endpoints; use long random strings (≥32 chars).
- AI output is generated fresh each time; keep project facts accurate and use the tone/custom instructions to steer it. The deterministic fallbacks only kick in if every provider fails.
- QasimDev's free routes are rate-limited upstream and occasionally return 500/402 (the Gemini route intermittently fails); `callQasim` tries the routes in order and `generate()` falls through to the next provider.
- Vercel serverless function limit: webhook (if ever served locally) and cron routes set `maxDuration = 60`, so a tick posts at most a couple of groups per invocation.
