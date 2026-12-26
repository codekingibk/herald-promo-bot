import { NextResponse } from "next/server";
import { isAuthed, jsonError, unauthorized } from "@/lib/auth";
import { createProject, deleteProject, listProjects, updateProject } from "@/lib/store";

export const runtime = "nodejs";

export async function GET() {
  if (!(await isAuthed())) return unauthorized();
  return NextResponse.json({ projects: await listProjects() });
}

export async function POST(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON");
  }
  if (!String(body.name || "").trim()) return jsonError("Name is required");
  const project = await createProject(body as never);
  return NextResponse.json({ project });
}

export async function PATCH(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON");
  }
  const id = Number(body.id);
  if (!Number.isFinite(id)) return jsonError("Missing project id");
  const project = await updateProject(id, body as never);
  if (!project) return jsonError("Project not found", 404);
  return NextResponse.json({ project });
}

export async function DELETE(req: Request) {
  if (!(await isAuthed())) return unauthorized();
  let body: { id?: number } = {};
  try {
    body = await req.json();
  } catch {
    /* ignore */
  }
  const id = Number(body.id);
  if (!Number.isFinite(id)) return jsonError("Missing project id");
  await deleteProject(id);
  return NextResponse.json({ ok: true });
}
