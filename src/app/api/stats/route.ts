import { NextResponse } from "next/server";
import { isAuthed, unauthorized } from "@/lib/auth";
import { one } from "@/lib/db";
import { getSettings, listActivity } from "@/lib/store";
import { getMe, getWebhookInfo } from "@/lib/telegram";

export const runtime = "nodejs";

export async function GET() {
  if (!(await isAuthed())) return unauthorized();

  const settings = await getSettings();
  const me = await getMe();
  const webhook = await getWebhookInfo();

  const counts = await one<{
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
  }>(`
    select
      (select count(*) from herald_groups where status <> 'removed')::int as groups_total,
      (select count(*) from herald_groups where enabled and can_post and status = 'active')::int as groups_enabled,
      (select count(*) from herald_groups where status = 'restricted')::int as groups_restricted,
      (select count(*) from herald_groups where status = 'pending')::int as groups_pending,
      (select count(*) from herald_groups where replies_enabled and status <> 'removed')::int as replies_on,
      (select count(*) from herald_activity where kind in ('promo','joke','manual') and status = 'sent' and created_at > now() - interval '24 hours')::int as posts_24h,
      (select count(*) from herald_activity where kind in ('promo','joke','manual') and status = 'sent' and created_at > now() - interval '7 days')::int as posts_7d,
      (select count(*) from herald_activity where kind = 'reply' and status = 'sent' and created_at > now() - interval '24 hours')::int as replies_24h,
      (select count(*) from herald_activity where kind = 'reply' and status = 'sent' and created_at > now() - interval '7 days')::int as replies_7d,
      (select count(*) from herald_activity where status = 'failed' and created_at > now() - interval '24 hours')::int as failed_24h,
      (select count(*) from herald_projects where enabled)::int as projects_on,
      (select count(*) from herald_projects)::int as projects_total
  `);

  const byKind = await one<{ promo: number; joke: number; reply: number; manual: number }>(`
    select
      count(*) filter (where kind = 'promo')::int as promo,
      count(*) filter (where kind = 'joke')::int as joke,
      count(*) filter (where kind = 'reply')::int as reply,
      count(*) filter (where kind = 'manual')::int as manual
    from herald_activity
    where status in ('sent','dry') and created_at > now() - interval '7 days'
  `);

  const activity = await listActivity({ limit: 8 });

  const backendUrl = (process.env.BOT_BACKEND_URL || "").replace(/\/+$/, "");

  return NextResponse.json({
    bot: {
      configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      dryRun: process.env.TELEGRAM_DRY_RUN === "1" || process.env.TELEGRAM_DRY_RUN === "true",
      username: me?.username || null,
      name: me?.first_name || null,
      groupLink: me?.username
        ? `https://t.me/${me.username}?startgroup=true&admin=post_messages+edit_messages+delete_messages`
        : null,
    },
    backend: {
      configured: Boolean(backendUrl),
      url: backendUrl || null,
      cronUrl: backendUrl ? `${backendUrl}/api/cron/tick` : "/api/cron/tick",
      webhookUrl: `${backendUrl || process.env.NEXT_PUBLIC_SITE_URL || ""}/api/telegram/webhook`,
    },
    webhook: {
      url: webhook?.url || null,
      pending: webhook?.pending_update_count ?? null,
      lastError: webhook?.last_error_message || null,
      lastErrorAt: webhook?.last_error_date ? new Date(webhook.last_error_date * 1000).toISOString() : null,
    },
    counts: counts || {},
    byKind7d: byKind || { promo: 0, joke: 0, reply: 0, manual: 0 },
    ai: {
      providerPref: settings.aiProvider,
      qasim: true,
      groq: Boolean(process.env.GROQ_API_KEY),
      gemini: Boolean(process.env.GEMINI_API_KEY),
      pollinations: true,
    },
    settings: {
      botName: settings.botName,
      ownerUsername: settings.ownerUsername,
      postingEnabled: settings.postingEnabled,
      repliesEnabled: settings.repliesEnabled,
      postingIntervalMinutes: settings.postingIntervalMinutes,
      maxPostsPerGroupPerDay: settings.maxPostsPerGroupPerDay,
      globalDailyPostCap: settings.globalDailyPostCap,
      jokeRatio: settings.jokeRatio,
      timezone: settings.timezone,
      quietStartHour: settings.quietStartHour,
      quietEndHour: settings.quietEndHour,
      replyDisclosure: settings.replyDisclosure,
    },
    activity,
    now: new Date().toISOString(),
  });
}
