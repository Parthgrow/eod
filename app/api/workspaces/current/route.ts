import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { requireCan, roleOf } from "@/lib/authz";
import { roleCan } from "@/lib/permissions";
import { workspaceLabel } from "@/lib/org";
import { getWorkspace, renameWorkspace } from "@/lib/workspaces";

// The open workspace, and what I may do in it.
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const [org, role] = await Promise.all([getWorkspace(session.orgId), roleOf(session)]);
  if (!org) return Response.json({ error: "Workspace not found." }, { status: 404 });
  return Response.json({
    workspace: { id: org.id, name: workspaceLabel(org), kind: org.kind, autoJoinDomain: org.autoJoinDomain },
    role,
    can: { invite: org.kind !== "personal" && roleCan(role, "workspace.invite"), manage: roleCan(role, "workspace.manage") },
  });
}

// Rename: { name }. Admins only.
export async function PATCH(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const allowed = await requireCan(session, "workspace.manage");
  if (allowed !== true) return allowed;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });
  const result = await renameWorkspace(session.orgId, body.name, { userId: session.userId });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ workspace: { id: result.id, name: result.name } });
}
