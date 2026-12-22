import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { requireCan } from "@/lib/authz";
import { createInvite, listPublicInvites } from "@/lib/invites";
import type { InviteInfo } from "@/lib/invite-rules";

// The stored hash never leaves the server.
function publicInfo<T extends InviteInfo>(info: T): Omit<T, "hash"> {
  const copy: Partial<T> = { ...info };
  delete copy.hash;
  return copy as Omit<T, "hash">;
}

// Invite links of the open workspace (never the tokens themselves).
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const allowed = await requireCan(session, "workspace.invite");
  if (allowed !== true) return allowed;

  return Response.json({ invites: await listPublicInvites(session.orgId) });
}

// Creates a link: { days?, maxUses? }. The token is returned once, here.
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const allowed = await requireCan(session, "workspace.invite");
  if (allowed !== true) return allowed;

  const body = (await readJson(request)) ?? {};
  const result = await createInvite(session.orgId, { userId: session.userId }, {
    days: typeof body.days === "number" ? body.days : undefined,
    maxUses: typeof body.maxUses === "number" ? body.maxUses : undefined,
  });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });

  const origin = new URL(request.url).origin;
  return Response.json({ url: `${origin}/join/${result.token}`, invite: publicInfo(result.info) }, { status: 201 });
}
