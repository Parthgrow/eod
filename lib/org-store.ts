import "server-only";
import { kv } from "@vercel/kv";
import {
  orgKey,
  orgMembersKey,
  orgMemberKey,
  userKey,
  userOrgsKey,
} from "@/lib/kv-keys";
import {
  domainOf,
  isMemberRole,
  isPublicDomain,
  type Membership,
  type MemberRole,
  type Organization,
} from "@/lib/org";

export async function getOrg(orgId: string): Promise<Organization | null> {
  const org = await kv.hgetall<Organization>(orgKey(orgId));
  return org ?? null;
}

// Resolves (creating if needed) the org for a user from their email domain,
// ensures their membership, and stamps their active org onto the user record.
// Idempotent, so it's safe to call on every sign-in — which also back-fills
// accounts created before organizations existed (no migration needed).
export async function resolveOrgForUser(user: {
  id: string;
  email: string;
}): Promise<string> {
  const domain = domainOf(user.email);
  const personal = !domain || isPublicDomain(domain);
  const orgId = personal ? `personal:${user.id}` : domain;
  const now = Date.now();

  // Create the org row only if it doesn't exist yet. Whoever creates it is its admin.
  let createdOrg = false;
  if (!(await kv.exists(orgKey(orgId)))) {
    createdOrg = true;
    const org: Organization = {
      id: orgId,
      kind: personal ? "personal" : "team",
      domain,
      name: personal ? user.email : domain,
      createdAt: now,
      createdBy: user.id,
    };
    await kv.hset(orgKey(orgId), org);
  }

  // Create the membership row only if absent (preserve the original joinedAt).
  if (!(await kv.exists(orgMemberKey(orgId, user.id)))) {
    const membership: Membership = {
      userId: user.id,
      orgId,
      role: createdOrg ? "admin" : "member",
      joinedAt: now,
    };
    await kv.hset(orgMemberKey(orgId, user.id), membership);
  }

  await Promise.all([
    kv.sadd(orgMembersKey(orgId), user.id), // org → users index
    kv.sadd(userOrgsKey(user.id), orgId), // user → orgs index (many-to-many seam)
    kv.hset(userKey(user.id), { orgId }), // active-org pointer on the user record
  ]);

  return orgId;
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
// orgId is read from the user record — never from request input.
export async function getUserContext(userId: string): Promise<UserContext | null> {
  const user = await kv.hgetall<{ id?: string; email?: string; orgId?: string }>(userKey(userId));
  if (!user?.email || !user.orgId) return null;
  return { userId, email: user.email, orgId: user.orgId };
}

// A member's role, or null if they aren't a member of the org. Rows written
// before roles existed have no usable role; they read as "member".
export async function getMemberRole(orgId: string, userId: string): Promise<MemberRole | null> {
  const row = await kv.hgetall<{ role?: string }>(orgMemberKey(orgId, userId));
  if (!row) return null;
  return isMemberRole(row.role) ? row.role : "member";
}
