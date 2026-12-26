import Link from "next/link";

export const metadata = { title: "Privacy — Herald" };

export default function PrivacyPage() {
  const owner = process.env.OWNER_USERNAME || "IBUKUNHASBIGBALLS";
  return (
    <div className="doc">
      <h1>Privacy policy</h1>
      <p>
        Herald is a private Telegram assistant bot and dashboard operated by <strong>@{owner}</strong>. It posts about @{owner}&apos;s
        projects in Telegram groups, answers messages when tagged, and is clearly labelled as an AI assistant. This page explains what
        data it stores and processes.
      </p>

      <h2>What is stored</h2>
      <ul>
        <li>
          <strong>Telegram group metadata</strong> — chat id, title, public username, chat type, bot permissions, and whether posting
          and replies are enabled for that chat.
        </li>
        <li>
          <strong>Message context</strong> — for each group the bot is in, the text of the 12 most recent non-command messages
          (author display name + text, trimmed) is kept so replies have context. It is overwritten as new messages arrive.
        </li>
        <li>
          <strong>Bot output and activity log</strong> — every post and reply the bot produces (or drafts manually), the chat it went
          to, the AI provider used, timestamps, and any error.
        </li>
        <li>
          <strong>Private messages</strong> — when someone DMs the bot, the message text is processed to generate a reply, a short
          per-user rate-limit counter is kept for one hour, and the exchange is logged like any other reply.
        </li>
        <li>
          <strong>Settings</strong> — bot name, owner username/id, schedule, caps, tone and disclosure text.
        </li>
      </ul>

      <h2>AI processing</h2>
      <p>
        Prompts (message context + project facts you configured) are sent to the configured AI provider to generate text: QasimDev API
        (<code>api.qasimdev.dpdns.org</code>, free Gemini Flash endpoint, prompts are sent in the request URL) by default, then
        Pollinations (free, no account), or Groq / Google Gemini if their API keys are configured. Those providers process the prompt
        under their own terms. The bot never sends Telegram bot tokens or dashboard credentials to an AI provider.
      </p>

      <h2>Where it runs</h2>
      <p>
        The Telegram webhook and scheduler run on a Render web service backed by the same Postgres database as this dashboard; the
        dashboard itself runs on Vercel. Messages received by the bot are processed on the Render service and the generated output,
        status and timestamps are logged in Postgres.
      </p>

      <h2>Analytics</h2>
      <p>
        The dashboard uses Vercel Web Analytics and Speed Insights in production. They are aggregate, cookie-free measurements of page
        views and performance. No analytics are loaded during local development.
      </p>

      <h2>Telegram data</h2>
      <p>
        The bot receives updates through the Telegram Bot API: messages, channel posts, and membership changes. Update ids are kept in
        the database briefly to prevent duplicate processing.
      </p>

      <h2>Retention and removal</h2>
      <ul>
        <li>Message context is capped at 12 messages per group and is replaced continuously.</li>
        <li>Removing the bot from a group stops all processing for that group; the dashboard entry can be deleted by the owner.</li>
        <li>The owner can clear the activity log at any time from the Activity page.</li>
        <li>To request removal of stored data, contact @{owner} on Telegram.</li>
      </ul>

      <h2>Disclosure</h2>
      <p>
        The bot&apos;s Telegram bio and every autonomous post state that it is an AI assistant posting on behalf of @{owner}. It does
        not impersonate @{owner}.
      </p>

      <p style={{ marginTop: 26 }}>
        <Link href="/">← Back to the console</Link>
      </p>
    </div>
  );
}
