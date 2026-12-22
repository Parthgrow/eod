import { requireSession } from "@/lib/dal";
import { createSession } from "@/lib/session";
import { ensureDefaults, removeMember } from "@/lib/workspaces";

// Leaves the open workspace (not your personal one; not as its last admin),
// then opens another workspace you're in.
export async function POST() {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const result = await removeMember(session.orgId, session.userId, { userId: session.userId });
  if (result !== true) return Response.json({ error: result.error }, { status: result.status });

  const next = await ensureDefaults({ id: session.userId, email: session.email });
  await createSession({ id: session.userId, email: session.email }, next);
  return Response.json({ ok: true, current: next });
}
