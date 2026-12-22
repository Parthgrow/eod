import { getSession, createSession } from "@/lib/session";
import { acceptInvite, previewInvite } from "@/lib/invites";
import { switchWorkspace } from "@/lib/workspaces";

type Params = { params: Promise<{ token: string }> };

// What an invite link is for (workspace, who invited), without joining.
export async function GET(_request: Request, { params }: Params) {
  const { token } = await params;
  const session = await getSession();
  return Response.json(await previewInvite(token, session?.userId ?? null));
}

// Joins the link's workspace and opens it. Needs a signed-in user (any email).
export async function POST(_request: Request, { params }: Params) {
  const session = await getSession();
  if (!session?.userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { token } = await params;

  const result = await acceptInvite(token, { userId: session.userId });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });

  await switchWorkspace(session.userId, result.orgId);
  await createSession({ id: session.userId, email: session.email }, result.orgId);
  return Response.json({ ok: true, joined: result.joined, current: result.orgId });
}
