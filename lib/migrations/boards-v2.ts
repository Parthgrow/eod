import "server-only";
import { kv } from "@vercel/kv";
import { boardTicketKey, boardTicketsIndexKey, orgBoardsKey, orgMemberKey, orgMembersKey } from "@/lib/kv-keys";
import { ensureStoredBoards, listAllBoards } from "@/lib/boards-store";
import { getOrg } from "@/lib/org-store";
import { normalizeTicket, type Ticket } from "@/lib/tickets";
import type { Board } from "@/lib/boards";
import type { Membership } from "@/lib/org";

// One-off cleanup after boards became data. The app works without it — reads
// fall back to the original boards and to old-shape tickets — so this only
// makes the stored data match the new model. Safe to run more than once.
//
// Per org:
//  1. boards  — stores the boards the org currently sees (the original four for
//               a team, General + boards with tickets for a personal org).
//  2. admin   — makes the org's creator its admin if it has no admin yet (falls
//               back to the earliest member). Today admins and members can do
//               the same things; see lib/permissions.ts.
//  3. tickets — rewrites tickets still in the old shape (top-level provider /
//               projectId / tags) into `fields`. Re-reads each ticket right
//               before writing and skips it if someone edited it meanwhile.

export type OrgReport = {
  orgId: string;
  boards: { stored: boolean; ids: string[] };
  admin: { userId: string; changed: boolean } | null;
  tickets: { checked: number; converted: number; skipped: number };
};

export async function listOrgIds(): Promise<string[]> {
  const ids = new Set<string>();
  let cursor: string | number = 0;
  do {
    const [next, keys]: [string | number, string[]] = await kv.scan(cursor, { match: "org:*:members", count: 500 });
    for (const key of keys) ids.add(key.slice("org:".length, -":members".length));
    cursor = next;
  } while (String(cursor) !== "0");
  return [...ids].sort();
}

async function migrateAdmin(orgId: string, apply: boolean): Promise<OrgReport["admin"]> {
  const memberIds = await kv.smembers<string[]>(orgMembersKey(orgId));
  if (memberIds.length === 0) return null;
  const rows = (
    await Promise.all(memberIds.map((id) => kv.hgetall<Membership>(orgMemberKey(orgId, String(id)))))
  ).filter((m): m is Membership => m !== null);

  const existing = rows.find((m) => m.role === "admin");
  if (existing) return { userId: existing.userId, changed: false };

  const org = await getOrg(orgId);
  const pick =
    rows.find((m) => m.userId === org?.createdBy) ??
    [...rows].sort((a, b) => Number(a.joinedAt) - Number(b.joinedAt))[0];
  if (!pick) return null;
  if (apply) await kv.hset(orgMemberKey(orgId, pick.userId), { role: "admin" });
  return { userId: pick.userId, changed: true };
}

async function migrateTickets(orgId: string, boards: Board[], apply: boolean): Promise<OrgReport["tickets"]> {
  const report = { checked: 0, converted: 0, skipped: 0 };
  for (const board of boards) {
    const ids = await kv.smembers<string[]>(boardTicketsIndexKey(orgId, board.id));
    for (const rawId of ids) {
      const key = boardTicketKey(orgId, board.id, String(rawId));
      const raw = await kv.get<Ticket>(key);
      if (!raw) continue;
      report.checked++;
      const normalized = normalizeTicket(raw, board);
      if (normalized === raw) continue;
      if (!apply) {
        report.converted++;
        continue;
      }
      const again = await kv.get<Ticket>(key);
      if (!again || again.updatedAt !== raw.updatedAt) {
        report.skipped++; // edited meanwhile; that edit already stored the new shape
        continue;
      }
      await kv.set(key, normalized);
      report.converted++;
    }
  }
  return report;
}

export async function migrateOrg(orgId: string, apply: boolean): Promise<OrgReport> {
  const alreadyStored = (await kv.zcard(orgBoardsKey(orgId))) > 0;
  const boards = apply ? await ensureStoredBoards(orgId) : await listAllBoards(orgId);
  const admin = await migrateAdmin(orgId, apply);
  const tickets = await migrateTickets(orgId, boards, apply);
  return {
    orgId,
    boards: { stored: !alreadyStored, ids: boards.map((b) => b.id) },
    admin,
    tickets,
  };
}
