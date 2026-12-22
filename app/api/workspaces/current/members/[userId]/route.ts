import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { requireCan } from "@/lib/authz";
import { isMemberRole } from "@/lib/org";
import { removeMember, setMemberRole } from "@/lib/workspaces";

type Params = { params: Promise<{ userId: string }> };

// Removes someone from the open workspace. Admins only (to leave yourself,
// use /api/workspaces/current/leave).
export async function DELETE(_request: Request, { params }: Params) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const allowed = await requireCan(session, "workspace.manage");
  if (allowed !== true) return allowed;

  const { userId } = await params;
  const result = await removeMember(session.orgId, userId, { userId: session.userId });
  if (result !== true) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}

// Changes someone's role: { role: "admin" | "member" }. Admins only.
export async function PATCH(request: Request, { params }: Params) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const allowed = await requireCan(session, "workspace.manage");
  if (allowed !== true) return allowed;

  const body = await readJson(request);
  if (!isMemberRole(body?.role)) return Response.json({ error: "role must be admin or member." }, { status: 400 });
  const { userId } = await params;
  const result = await setMemberRole(session.orgId, userId, body.role);
  if (result !== true) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
