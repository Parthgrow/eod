import "server-only";
import { randomBytes } from "node:crypto";
import { kv } from "@vercel/kv";
import { orgKey, orgMemberKey, orgMembersKey, userKey, userOrgsKey } from "@/lib/kv-keys";
import {
  autoJoinDomainOf,
  domainOf,
  isMemberRole,
  isPublicDomain,
  MAX_WORKSPACES_PER_USER,
  personalOrgId,
  validateWorkspaceName,
  workspaceLabel,
  type Membership,
  type MemberRole,
  type Organization,
} from "@/lib/org";
import { recordEvent } from "@/lib/events/log";
import type { Actor } from "@/lib/events/types";

// Workspaces and memberships. This module is the ONLY place a membership is
// added or removed, and the only place the "last used workspace" changes.
// The session decides which workspace a request works in (lib/dal.ts); this
// module decides which workspaces a user may be in.

export type WorkspaceError = { error: string; status: number };

export type WorkspaceSummary = {
  id: string;
  name: string; // "Personal" for the personal workspace
  kind: Organization["kind"];
  role: MemberRole;
  autoJoinDomain?: string;
};

export async function getWorkspace(orgId: string): Promise<Organization | null> {
  const org = await kv.hgetall<Organization>(orgKey(orgId));
  return org && org.id ? org : null;
}

export async function isMember(orgId: string, userId: string): Promise<boolean> {
  return (await kv.sismember(orgMembersKey(orgId), userId)) === 1;
}

// Creates the workspace row only if it doesn't exist. Returns whether it did.
async function ensureOrg(org: Organization): Promise<boolean> {
  if (await kv.exists(orgKey(org.id))) return false;
  await kv.hset(orgKey(org.id), org);
  return true;
}

// Adds a membership; does nothing if it already exists (keeps the original
// role and joinedAt). Returns whether the user was newly added.
export async function addMember(orgId: string, userId: string, role: MemberRole): Promise<boolean> {
  const row: Membership = { userId, orgId, role, joinedAt: Date.now() };
  const created = (await kv.hsetnx(orgMemberKey(orgId, userId), "userId", userId)) === 1;
  if (created) await kv.hset(orgMemberKey(orgId, userId), row);
  await Promise.all([kv.sadd(orgMembersKey(orgId), userId), kv.sadd(userOrgsKey(userId), orgId)]);
  return created;
}

// ---- sign-in ----------------------------------------------------------------------

// Called on every sign-in (idempotent). Makes sure the user has their personal
// workspace and, for a company email, membership of the company workspace;
// then picks the workspace to open: the last one used if they're still in it,
// else the company workspace, else personal.
export async function ensureDefaults(user: { id: string; email: string }): Promise<string> {
  const now = Date.now();
  const domain = domainOf(user.email);

  const personalId = personalOrgId(user.id);
  if (
    await ensureOrg({ id: personalId, kind: "personal", domain, name: user.email, createdAt: now, createdBy: user.id })
  ) {
    await recordEvent(personalId, { userId: user.id, via: "system" }, { type: "workspace.created", name: "Personal" });
  }
  await addMember(personalId, user.id, "admin");

  let companyId: string | null = null;
  if (domain && !isPublicDomain(domain)) {
    companyId = domain;
    const created = await ensureOrg({
      id: domain,
      kind: "team",
      domain,
      name: domain,
      autoJoinDomain: domain,
      createdAt: now,
      createdBy: user.id,
    });
    const joined = await addMember(domain, user.id, created ? "admin" : "member");
    if (joined) {
      await recordEvent(domain, { userId: user.id, via: "system" }, { type: "member.joined", userId: user.id, how: created ? "created" : "domain" });
    }
  }

  const user0 = await kv.hgetall<{ orgId?: string }>(userKey(user.id));
  const last = user0?.orgId;
  const active = last && (await isMember(last, user.id)) ? last : companyId ?? personalId;
  if (active !== last) await kv.hset(userKey(user.id), { orgId: active });
  return active;
}

// ---- reading ----------------------------------------------------------------------

export async function listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  const ids = (await kv.smembers<string[]>(userOrgsKey(userId))).map(String);
  if (ids.length === 0) return [];
  const [orgs, rows] = await Promise.all([
    Promise.all(ids.map((id) => getWorkspace(id))),
    Promise.all(ids.map((id) => kv.hgetall<{ role?: string }>(orgMemberKey(id, userId)))),
  ]);
  const out: WorkspaceSummary[] = [];
  orgs.forEach((org, i) => {
    if (!org || !rows[i]) return; // left / removed but index not cleaned: skip
    out.push({
      id: org.id,
      name: workspaceLabel(org),
      kind: org.kind,
      role: isMemberRole(rows[i]!.role) ? (rows[i]!.role as MemberRole) : "member",
      ...(autoJoinDomainOf(org) ? { autoJoinDomain: autoJoinDomainOf(org) } : {}),
    });
  });
  // Personal first, then by name.
  return out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "personal" ? -1 : 1));
}

export type MemberSummary = { userId: string; email: string; role: MemberRole; joinedAt: number };

export async function listMembersWithRoles(orgId: string): Promise<MemberSummary[]> {
  const ids = (await kv.smembers<string[]>(orgMembersKey(orgId))).map(String);
  const rows = await Promise.all(
    ids.map(async (userId) => {
      const [user, row] = await Promise.all([
        kv.hgetall<{ email?: string }>(userKey(userId)),
        kv.hgetall<{ role?: string; joinedAt?: number }>(orgMemberKey(orgId, userId)),
      ]);
      if (!user?.email || !row) return null;
      return {
        userId,
        email: user.email,
        role: isMemberRole(row.role) ? (row.role as MemberRole) : "member",
        joinedAt: Number(row.joinedAt ?? 0),
      } satisfies MemberSummary;
    })
  );
  return rows.filter((m): m is MemberSummary => m !== null).sort((a, b) => a.email.localeCompare(b.email));
}

// ---- changes ----------------------------------------------------------------------

export async function createWorkspace(rawName: unknown, actor: Actor): Promise<Organization | WorkspaceError> {
  const name = validateWorkspaceName(rawName);
  if (typeof name !== "string") return { error: name.error, status: 400 };
  if ((await kv.scard(userOrgsKey(actor.userId))) >= MAX_WORKSPACES_PER_USER) {
    return { error: `You can be in at most ${MAX_WORKSPACES_PER_USER} workspaces.`, status: 400 };
  }

  const org: Organization = {
    id: `ws_${randomBytes(6).toString("base64url")}`,
    kind: "team",
    domain: "",
    name,
    createdAt: Date.now(),
    createdBy: actor.userId,
  };
  await kv.hset(orgKey(org.id), org);
  await addMember(org.id, actor.userId, "admin");
  await recordEvent(org.id, actor, { type: "workspace.created", name });
  await recordEvent(org.id, actor, { type: "member.joined", userId: actor.userId, how: "created" });
  return org;
}

export async function renameWorkspace(orgId: string, rawName: unknown, actor: Actor): Promise<Organization | WorkspaceError> {
  const org = await getWorkspace(orgId);
  if (!org) return { error: "Workspace not found.", status: 404 };
  if (org.kind === "personal") return { error: "Your personal workspace can't be renamed.", status: 400 };
  const name = validateWorkspaceName(rawName);
  if (typeof name !== "string") return { error: name.error, status: 400 };
  if (name !== org.name) {
    await kv.hset(orgKey(orgId), { name });
    await recordEvent(orgId, actor, { type: "workspace.renamed", from: org.name, to: name });
  }
  return { ...org, name };
}

// Sets the workspace a user opens next time. The caller then re-issues the
// session (lib/session.ts createSession) with it.
export async function switchWorkspace(userId: string, orgId: string): Promise<true | WorkspaceError> {
  if (!(await isMember(orgId, userId))) return { error: "You're not a member of that workspace.", status: 403 };
  await kv.hset(userKey(userId), { orgId });
  return true;
}

async function adminCount(orgId: string): Promise<number> {
  const members = await listMembersWithRoles(orgId);
  return members.filter((m) => m.role === "admin").length;
}

// Removes someone (or yourself: leaving). Never the personal workspace, and a
// team workspace always keeps at least one admin.
export async function removeMember(orgId: string, userId: string, actor: Actor): Promise<true | WorkspaceError> {
  const org = await getWorkspace(orgId);
  if (!org) return { error: "Workspace not found.", status: 404 };
  if (org.kind === "personal") return { error: "Nobody can leave or be removed from a personal workspace.", status: 400 };

  const row = await kv.hgetall<{ role?: string }>(orgMemberKey(orgId, userId));
  if (!row) return { error: "That person isn't a member.", status: 404 };
  if (row.role === "admin" && (await adminCount(orgId)) <= 1) {
    return {
      error: "A workspace needs at least one admin. Make someone else an admin first.",
      status: 400,
    };
  }

  await Promise.all([
    kv.del(orgMemberKey(orgId, userId)),
    kv.srem(orgMembersKey(orgId), userId),
    kv.srem(userOrgsKey(userId), orgId),
  ]);
  // If it was their last-used workspace, point that at their personal one so
  // nothing that reads it (sign-in, MCP's default) lands here again. Open
  // browser sessions are moved on their next request (lib/dal.ts).
  const lastUsed = await kv.hget<string>(userKey(userId), "orgId");
  if (lastUsed === orgId) await kv.hset(userKey(userId), { orgId: personalOrgId(userId) });
  await recordEvent(orgId, actor, { type: "member.removed", userId, left: userId === actor.userId });
  return true;
}

// Admin ↔ member. Keeps at least one admin.
export async function setMemberRole(orgId: string, userId: string, role: MemberRole): Promise<true | WorkspaceError> {
  const org = await getWorkspace(orgId);
  if (!org || org.kind === "personal") return { error: "Roles can't be changed here.", status: 400 };
  const row = await kv.hgetall<{ role?: string }>(orgMemberKey(orgId, userId));
  if (!row) return { error: "That person isn't a member.", status: 404 };
  if (row.role === "admin" && role !== "admin" && (await adminCount(orgId)) <= 1) {
    return { error: "A workspace needs at least one admin.", status: 400 };
  }
  await kv.hset(orgMemberKey(orgId, userId), { role });
  return true;
}
