import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { kv } from "@vercel/kv";
import { inviteKey, inviteUsesKey, orgInvitesKey, userKey } from "@/lib/kv-keys";
import { addMember, getWorkspace, isMember, type WorkspaceError } from "@/lib/workspaces";
import { recordEvent } from "@/lib/events/log";
import { inviteStatus, INVITE_DEFAULT_DAYS, type InviteInfo, type InviteStatus } from "@/lib/invite-rules";
import type { Actor } from "@/lib/events/types";

// Workspace invite links ("capability links"): whoever has the link may join.
// Like MCP tokens, the raw token is shown once and only its SHA-256 is stored,
// so a KV leak doesn't leak working links. Each link expires, can be revoked,
// and counts how many people joined through it.

const TOKEN_RE = /^inv_[A-Za-z0-9_-]{43}$/;
const MAX_ACTIVE_INVITES = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_AFTER_EXPIRY_S = 30 * 24 * 60 * 60; // records linger a while so "expired" can be explained

type InviteRecord = { id: string; orgId: string; createdBy: string; expiresAt: number; maxUses?: number };

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function listInvites(orgId: string): Promise<(InviteInfo & { uses: number })[]> {
  const all = Object.values((await kv.hgetall<Record<string, InviteInfo>>(orgInvitesKey(orgId))) ?? {});
  const uses = await Promise.all(all.map((i) => kv.get<number>(inviteUsesKey(i.hash))));
  return all.map((i, n) => ({ ...i, uses: Number(uses[n] ?? 0) })).sort((a, b) => b.createdAt - a.createdAt);
}

export type PublicInvite = Omit<InviteInfo, "hash"> & { uses: number; status: InviteStatus };

// What the settings page / API show: no hashes, with each link's status now.
export async function listPublicInvites(orgId: string, now = Date.now()): Promise<PublicInvite[]> {
  return (await listInvites(orgId)).map((i) => {
    const copy: Partial<typeof i> = { ...i };
    delete copy.hash;
    return { ...(copy as Omit<typeof i, "hash">), status: inviteStatus(i, i.uses, now) };
  });
}

export async function createInvite(
  orgId: string,
  actor: Actor,
  opts: { days?: number; maxUses?: number } = {}
): Promise<{ token: string; info: InviteInfo } | WorkspaceError> {
  const org = await getWorkspace(orgId);
  if (!org) return { error: "Workspace not found.", status: 404 };
  if (org.kind === "personal") {
    return { error: "You can't invite people to your personal workspace. Create a team workspace first.", status: 400 };
  }
  const days = opts.days ?? INVITE_DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 30) return { error: "Links can last 1–30 days.", status: 400 };
  if (opts.maxUses !== undefined && (!Number.isInteger(opts.maxUses) || opts.maxUses < 1 || opts.maxUses > 100)) {
    return { error: "Max uses must be 1–100.", status: 400 };
  }

  const now = Date.now();
  const active = (await listInvites(orgId)).filter((i) => inviteStatus(i, i.uses, now) === "active");
  if (active.length >= MAX_ACTIVE_INVITES) {
    return { error: `At most ${MAX_ACTIVE_INVITES} active links. Revoke one first.`, status: 400 };
  }

  const token = `inv_${randomBytes(32).toString("base64url")}`;
  const hash = sha256(token);
  const expiresAt = now + days * DAY_MS;
  const info: InviteInfo = {
    id: randomUUID(),
    hash,
    hint: token.slice(0, 8),
    createdBy: actor.userId,
    createdAt: now,
    expiresAt,
    ...(opts.maxUses ? { maxUses: opts.maxUses } : {}),
  };
  const record: InviteRecord = {
    id: info.id,
    orgId,
    createdBy: actor.userId,
    expiresAt,
    ...(opts.maxUses ? { maxUses: opts.maxUses } : {}),
  };
  const ttl = Math.ceil((expiresAt - now) / 1000) + KEEP_AFTER_EXPIRY_S;
  await Promise.all([
    kv.set(inviteKey(hash), record, { ex: ttl }),
    kv.hset(orgInvitesKey(orgId), { [info.id]: info }),
  ]);
  await recordEvent(orgId, actor, { type: "invite.created", inviteId: info.id, expiresAt });
  return { token, info };
}

export async function revokeInvite(orgId: string, inviteId: string, actor: Actor): Promise<true | WorkspaceError> {
  const info = await kv.hget<InviteInfo>(orgInvitesKey(orgId), inviteId);
  if (!info) return { error: "Invite not found.", status: 404 };
  if (info.revokedAt) return true;
  // The token record stays (it expires on its own TTL) so the link says
  // "revoked" instead of "invalid"; inviteStatus() blocks it from now on.
  await kv.hset(orgInvitesKey(orgId), { [inviteId]: { ...info, revokedAt: Date.now() } });
  await recordEvent(orgId, actor, { type: "invite.revoked", inviteId });
  return true;
}

export type InvitePreview =
  | { ok: true; orgId: string; workspaceName: string; invitedBy: string; expiresAt: number; alreadyMember: boolean }
  | { ok: false; reason: "invalid" | "expired" | "used_up" | "revoked" };

async function lookup(raw: string): Promise<{ record: InviteRecord; info: InviteInfo | null; uses: number; hash: string } | null> {
  if (!TOKEN_RE.test(raw)) return null;
  const hash = sha256(raw);
  const record = await kv.get<InviteRecord>(inviteKey(hash));
  if (!record) return null;
  const [info, uses] = await Promise.all([
    kv.hget<InviteInfo>(orgInvitesKey(record.orgId), record.id),
    kv.get<number>(inviteUsesKey(hash)),
  ]);
  return { record, info, uses: Number(uses ?? 0), hash };
}

export async function previewInvite(raw: string, userId: string | null): Promise<InvitePreview> {
  const found = await lookup(raw);
  if (!found || !found.info) return { ok: false, reason: "invalid" };
  const status = inviteStatus(found.info, found.uses, Date.now());
  if (status !== "active") return { ok: false, reason: status };
  const [org, inviter, member] = await Promise.all([
    getWorkspace(found.record.orgId),
    kv.hgetall<{ email?: string }>(userKey(found.record.createdBy)),
    userId ? isMember(found.record.orgId, userId) : Promise.resolve(false),
  ]);
  if (!org) return { ok: false, reason: "invalid" };
  return {
    ok: true,
    orgId: org.id,
    workspaceName: org.name,
    invitedBy: inviter?.email ?? "a teammate",
    expiresAt: found.record.expiresAt,
    alreadyMember: member,
  };
}

// Joins the invite's workspace as a member. Joining a workspace you're already
// in is fine (no-op) and doesn't use up the link.
export async function acceptInvite(raw: string, user: { userId: string }): Promise<{ orgId: string; joined: boolean } | WorkspaceError> {
  const found = await lookup(raw);
  if (!found || !found.info) return { error: "This invite link isn't valid.", status: 404 };
  const now = Date.now();
  const status = inviteStatus(found.info, found.uses, now);
  if (status !== "active") return { error: INVITE_ERRORS[status], status: 410 };
  const { orgId } = found.record;

  if (await isMember(orgId, user.userId)) return { orgId, joined: false };

  // Count the use atomically first, so two people racing for the last use of a
  // limited link can't both get in.
  const used = await kv.incr(inviteUsesKey(found.hash));
  if (found.record.maxUses && used > found.record.maxUses) {
    await kv.decr(inviteUsesKey(found.hash));
    return { error: INVITE_ERRORS.used_up, status: 410 };
  }
  await kv.expireat(inviteUsesKey(found.hash), Math.ceil(found.record.expiresAt / 1000) + KEEP_AFTER_EXPIRY_S);

  const joined = await addMember(orgId, user.userId, "member");
  if (joined) {
    await recordEvent(orgId, { userId: user.userId }, { type: "member.joined", userId: user.userId, how: "invite", inviteId: found.record.id });
  }
  return { orgId, joined };
}

const INVITE_ERRORS = {
  expired: "This invite link has expired. Ask for a new one.",
  used_up: "This invite link has been used up. Ask for a new one.",
  revoked: "This invite link was revoked. Ask for a new one.",
} as const;
