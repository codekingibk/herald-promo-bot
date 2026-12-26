import { NextResponse } from "next/server";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { firstPostDate, refreshGroupPermission, sendPostNow } from "@/lib/core";
import { deleteGroup, getGroup, getSettings, listGroups, updateGroup } from "@/lib/store";
import { getChat, getMe } from "@/lib/telegram";
import type { Group } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  if (!(await isAuthed())) return unauthorized();
  return NextResponse.json({ groups: await listGroups() });
}

export async function POST(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON");
  }
  const action = String(body.action || "");
  const chatId = body.chatId !== undefined ? String(body.chatId) : "";

  try {
    switch (action) {
      case "refresh": {
        if (!chatId) return jsonError("chatId required");
        const group = await refreshGroupPermission(chatId);
        return NextResponse.json({ group });
      }

      case "refresh_all": {
        const me = await getMe();
        if (!me) return jsonError("Telegram bot token is not configured");
        const groups = await listGroups();
        const updated: Group[] = [];
        for (const g of groups) {
          const fresh = await refreshGroupPermission(g.chat_id, {
            botId: me.id,
            fallbackChat: { title: g.title, username: g.username ?? undefined, type: g.type as never },
          }).catch(() => null);
          if (fresh) updated.push(fresh);
        }
        return NextResponse.json({ groups: updated });
      }

      case "add": {
        const raw = String(body.chatId || "").trim();
        if (!raw) return jsonError("Enter a chat id (e.g. -1001234567890) or @username");
        const me = await getMe();
        if (!me) return jsonError("Telegram bot token is not configured");
        const chat = await getChat(raw);
        const group = await refreshGroupPermission(String(chat.id), {
          botId: me.id,
          discoveredVia: "dashboard",
          fallbackChat: chat,
        });
        if (group.status === "removed") {
          return jsonError(`Bot cannot see that chat. Add the bot to the group first. (${group.last_error || "not a member"})`, 409);
        }
        return NextResponse.json({ group });
      }

      case "toggle_enabled": {
        const want = Boolean(body.enabled);
        let group = await getGroup(chatId);
        if (!group) return jsonError("Group not found", 404);
        if (want) {
          if (!group.can_post || !group.bot_is_admin) {
            group = await refreshGroupPermission(chatId, {
              fallbackChat: { title: group.title, username: group.username ?? undefined, type: group.type as never },
            });
          }
          if (!group.can_post || group.status === "removed") {
            return jsonError(
              `Telegram says the bot can't post here yet: ${group.last_error || "no permission"}. Make the bot an admin or allow members to send messages, then refresh.`,
              409,
            );
          }
          const settings = await getSettings();
          const now = new Date();
          const soon = new Date(now.getTime() + (2 + Math.random() * 18) * 60_000);
          const existingNext = group.next_post_at ? new Date(group.next_post_at) : null;
          const nextPostAt =
            existingNext && existingNext > now && existingNext < firstPostDate(now, settings)
              ? existingNext.toISOString()
              : soon.toISOString();
          group = await updateGroup(chatId, {
            enabled: true,
            status: "active",
            last_error: null,
            next_post_at: nextPostAt,
          });
        } else {
          group = await updateGroup(chatId, { enabled: false });
        }
        return NextResponse.json({ group });
      }

      case "toggle_replies": {
        const group = await updateGroup(chatId, { replies_enabled: Boolean(body.enabled) });
        if (!group) return jsonError("Group not found", 404);
        return NextResponse.json({ group });
      }

      case "approve_pending": {
        // Bulk opt-in: adding the bot to chats never enables posting by itself, so the owner
        // can approve every pending chat in one click after adding the bot to the ones he wants.
        const me = await getMe();
        if (!me) return jsonError("Telegram bot token is not configured");
        const pending = (await listGroups()).filter((g) => g.status === "pending");
        const settings = await getSettings();
        let approved = 0;
        let skipped = 0;
        for (const g of pending) {
          const fresh = await refreshGroupPermission(g.chat_id, {
            botId: me.id,
            fallbackChat: { title: g.title, username: g.username ?? undefined, type: g.type as never },
          }).catch(() => null);
          if (!fresh || !fresh.can_post || fresh.status === "removed") {
            skipped++;
            if (fresh && fresh.status === "restricted") {
              await updateGroup(g.chat_id, { enabled: false, status: "restricted" });
            }
            continue;
          }
          const now = new Date();
          const soon = new Date(now.getTime() + (2 + Math.random() * 18) * 60_000);
          const existingNext = fresh.next_post_at ? new Date(fresh.next_post_at) : null;
          const nextPostAt =
            existingNext && existingNext > now && existingNext < firstPostDate(now, settings)
              ? existingNext.toISOString()
              : soon.toISOString();
          await updateGroup(g.chat_id, {
            enabled: true,
            status: "active",
            last_error: null,
            next_post_at: nextPostAt,
          });
          approved++;
        }
        return NextResponse.json({ groups: await listGroups(), approved, skipped });
      }

      case "delete": {
        await deleteGroup(chatId);
        return NextResponse.json({ ok: true });
      }

      case "test_post": {
        const group = await getGroup(chatId);
        if (!group) return jsonError("Group not found", 404);
        const outcome = await sendPostNow(chatId, "promo", "dashboard:test");
        if (!outcome.ok) return NextResponse.json({ outcome }, { status: 502 });
        return NextResponse.json({ outcome });
      }

      default:
        return jsonError(`Unknown action: ${action}`);
    }
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : String(e), 500);
  }
}
