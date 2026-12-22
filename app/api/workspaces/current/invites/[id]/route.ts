import { kv } from "@vercel/kv";
import { requireSession } from "@/lib/dal";
import { can } from "@/lib/authz";
import { orgInvitesKey } from "@/lib/kv-keys";
import { revokeInvite } from "@/lib/invites";
import type { InviteInfo } from "@/lib/invite-rules";

type Params = { params: Promise<{ id: string }> };

// Revokes a link. Your own links: anyone who can invite. Others': admins.
export async function DELETE(_request: Request, { params }: Params) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const { id } = await params;

  const info = await kv.hget<InviteInfo>(orgInvitesKey(session.orgId), id);
  if (!info) return Response.json({ error: "Invite not found." }, { status: 404 });
  const allowed = info.createdBy === session.userId ? await can(session, "workspace.invite") : await can(session, "workspace.manage");
  if (!allowed) return Response.json({ error: "Only an admin can revoke someone else's link." }, { status: 403 });

  const result = await revokeInvite(session.orgId, id, { userId: session.userId });
  if (result !== true) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
