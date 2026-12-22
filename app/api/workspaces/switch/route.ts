import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { createSession } from "@/lib/session";
import { switchWorkspace } from "@/lib/workspaces";

// Opens another workspace I'm a member of: { orgId }. Re-issues the session
// cookie — everything else reads the workspace from it.
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const body = await readJson(request);
  const orgId = typeof body?.orgId === "string" ? body.orgId : "";
  if (!orgId) return Response.json({ error: "orgId is required." }, { status: 400 });

  const result = await switchWorkspace(session.userId, orgId);
  if (result !== true) return Response.json({ error: result.error }, { status: result.status });

  await createSession({ id: session.userId, email: session.email }, orgId);
  return Response.json({ ok: true, current: orgId });
}
