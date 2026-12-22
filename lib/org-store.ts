import "server-only";
import { kv } from "@vercel/kv";
import { orgKey, orgMembersKey, orgMemberKey, userKey } from "@/lib/kv-keys";
import { isMemberRole, type MemberRole, type Organization } from "@/lib/org";
import { ensureDefaults } from "@/lib/workspaces";

export async function getOrg(orgId: string): Promise<Organization | null> {
  const org = await kv.hgetall<Organization>(orgKey(orgId));
  return org ?? null;
}

// Kept for older callers: sign-in now goes through ensureDefaults in
// lib/workspaces.ts (personal workspace for everyone + company auto-join + the
// last workspace used).
export async function resolveOrgForUser(user: { id: string; email: string }): Promise<string> {
  return ensureDefaults(user);
}

export type OrgMember = { userId: string; email: string };

export async function listMembers(orgId: string): Promise<OrgMember[]> {
  const ids = await kv.smembers<string[]>(orgMembersKey(orgId));
  if (!ids.length) return [];

  const members = await Promise.all(
    ids.map(async (userId) => {
      const user = await kv.hgetall<{ email?: string }>(userKey(userId));
      return { userId, email: user?.email ?? "" };
    })
  );
  return members.filter((m) => m.email).sort((a, b) => a.email.localeCompare(b.email));
}

export type UserContext = { userId: string; email: string; orgId: string };

// Identity for callers that don't have a session cookie (the MCP server). The
// workspace is the one the MCP token was created for (`orgId`), if the user is
// still in it; tokens from before workspaces fall back to the user's last-used
// workspace. Never from request input.
export async function getUserContext(userId: string, orgId?: string): Promise<UserContext | null> {
  const user = await kv.hgetall<{ id?: string; email?: string; orgId?: string }>(userKey(userId));
  if (!user?.email) return null;
  if (orgId) {
    const member = await kv.sismember(orgMembersKey(orgId), userId);
    return member ? { userId, email: user.email, orgId } : null;
  }
  if (!user.orgId) return null;
  return { userId, email: user.email, orgId: user.orgId };
}

// A member's role, or null if they aren't a member of the org. Rows written
// before roles existed have no usable role; they read as "member".
export async function getMemberRole(orgId: string, userId: string): Promise<MemberRole | null> {
  const row = await kv.hgetall<{ role?: string }>(orgMemberKey(orgId, userId));
  if (!row) return null;
  return isMemberRole(row.role) ? row.role : "member";
}
