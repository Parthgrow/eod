import "server-only";
import { getMemberRole } from "@/lib/org-store";
import { roleCan, type Action } from "@/lib/permissions";
import type { MemberRole } from "@/lib/org";

// The server side of lib/permissions.ts: reads the caller's role from their
// membership row (not the session cookie), so a role change applies at once.

export type Actor = { userId: string; orgId: string };

export async function can(actor: Actor, action: Action): Promise<boolean> {
  return roleCan(await getMemberRole(actor.orgId, actor.userId), action);
}

export async function roleOf(actor: Actor): Promise<MemberRole | null> {
  return getMemberRole(actor.orgId, actor.userId);
}

// For route handlers: true, or the 403 Response to return.
export async function requireCan(actor: Actor, action: Action): Promise<true | Response> {
  if (await can(actor, action)) return true;
  return Response.json({ error: "You don't have permission to do that." }, { status: 403 });
}
