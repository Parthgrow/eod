import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { createSession } from "@/lib/session";
import { createWorkspace, listWorkspaces, switchWorkspace } from "@/lib/workspaces";

// The workspaces I'm in (for the switcher), and which one is open.
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  return Response.json({ workspaces: await listWorkspaces(session.userId), current: session.orgId });
}

// Creates a team workspace { name }; you become its admin and it opens.
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const result = await createWorkspace(body.name, { userId: session.userId });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });

  await switchWorkspace(session.userId, result.id);
  await createSession({ id: session.userId, email: session.email }, result.id);
  return Response.json({ workspace: { id: result.id, name: result.name } }, { status: 201 });
}
