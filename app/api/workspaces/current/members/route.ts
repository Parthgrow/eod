import { requireSession } from "@/lib/dal";
import { listMembersWithRoles } from "@/lib/workspaces";

// Members of the open workspace, with their roles.
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  return Response.json({ members: await listMembersWithRoles(session.orgId) });
}
