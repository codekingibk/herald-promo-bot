import { NextResponse } from "next/server";
import {
  AiError,
  buildCustomMessages,
  buildJokeMessages,
  buildPromoMessages,
  buildQasimCustomPrompt,
  buildQasimJokePrompt,
  buildQasimPromoPrompt,
  clampText,
  FALLBACK_JOKES,
  generate,
} from "@/lib/ai";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { appendDisclosure } from "@/lib/core";
import {
  getGroup,
  getSettings,
  listProjects,
  logActivity,
  pickProject,
  recentPostsForMemory,
  updateGroup,
} from "@/lib/store";
import { isForbiddenError, sendMessage } from "@/lib/telegram";
import type { Project } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON");
  }
  const action = String(body.action || "");
  const kind = String(body.kind || "promo") as "promo" | "joke" | "custom";
  const hint = String(body.hint || "").trim().slice(0, 600);
  const settings = await getSettings();
  const projects = await listProjects();

  if (action === "generate") {
    const recent = settings.memorySize > 0 ? await recentPostsForMemory(settings.memorySize) : [];
    let text = "";
    let provider = "fallback";
    let project: Project | null = null;
    try {
      if (kind === "promo") {
        const want = Number(body.projectId) || 0;
        project =
          (want ? projects.find((p) => p.id === want && p.enabled) : null) ||
          (await pickProject());
        if (!project) return jsonError("No enabled projects. Add one on the Projects page.");
        const res = await generate(
          buildPromoMessages({
            settings,
            project,
            allProjects: projects,
            recent,
            variant: hint || undefined,
          }),
          { provider: settings.aiProvider, temperature: 0.9, maxTokens: 400, compact: buildQasimPromoPrompt({ settings, project, allProjects: projects, recent, variant: hint || undefined }) },
        );
        text = clampText(res.text, 640);
        provider = res.provider;
      } else if (kind === "joke") {
        const msgs = buildJokeMessages({ settings, recent });
        if (hint) msgs[1].content = `Write the joke now. Topic/angle: ${hint}`;
        const res = await generate(msgs, {
          provider: settings.aiProvider,
          temperature: 1.0,
          maxTokens: 260,
          compact: buildQasimJokePrompt({ settings, recent, hint: hint || undefined }),
        });
        text = clampText(res.text, 340);
        provider = res.provider;
      } else {
        const res = await generate(buildCustomMessages({ settings, hint, projects }), {
          provider: settings.aiProvider,
          temperature: 0.85,
          maxTokens: 400,
          compact: buildQasimCustomPrompt({ settings, hint, projects }),
        });
        text = clampText(res.text, 640);
        provider = res.provider;
      }
    } catch (e) {
      const errors = e instanceof AiError ? e.errors : [e instanceof Error ? e.message : String(e)];
      console.error("[herald:compose] AI failed:", errors.join(" | "));
      provider = "fallback";
      if (kind === "promo" && project) {
        const link = project.url || (project.bot_username ? `https://t.me/${project.bot_username}` : "");
        text = `${project.tagline}.\n\nThat's ${project.name}${link ? ` — ${link}` : ""}.`;
      } else if (kind === "joke") {
        text = FALLBACK_JOKES[Math.floor(Math.random() * FALLBACK_JOKES.length)];
      } else {
        return NextResponse.json(
          { error: "AI is unreachable right now. Write the message yourself below.", errors },
          { status: 502 },
        );
      }
    }
    return NextResponse.json({
      body: text,
      full: appendDisclosure(text, settings.disclosure),
      provider,
      project: project ? { id: project.id, name: project.name } : null,
    });
  }

  if (action === "send") {
    const chatId = String(body.chatId || "").trim();
    const text = String(body.text || "").trim();
    if (!chatId) return jsonError("Pick a chat first.");
    if (!text) return jsonError("Message is empty.");
    if (text.length > 4000) return jsonError("Telegram messages are limited to 4096 characters.");
    const group = await getGroup(chatId);
    if (!group) return jsonError("Unknown chat. Add the group on the Groups page first.", 404);
    const started = new Date();
    try {
      const res = await sendMessage(chatId, text);
      await logActivity({
        kind: kind === "joke" ? "joke" : kind === "promo" ? "promo" : "manual",
        chat_id: chatId,
        chat_title: group.title,
        content: text,
        status: res.dry ? "dry" : "sent",
        provider: String(body.provider || "manual"),
        triggered_by: "dashboard:compose",
      });
      return NextResponse.json({ ok: true, dry: res.dry, messageId: res.message_id });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await logActivity({
        kind: "manual",
        chat_id: chatId,
        chat_title: group.title,
        content: text,
        status: "failed",
        provider: "manual",
        triggered_by: "dashboard:compose",
        meta: { error: msg, at: started.toISOString() },
      });
      if (isForbiddenError(e)) {
        await updateGroup(chatId, { can_post: false, status: "restricted", last_error: msg });
      }
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  return jsonError(`Unknown action: ${action}`);
}
