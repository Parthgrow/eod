import "server-only";
import { cache } from "react";
import { kv } from "@vercel/kv";
import { boardDefKey, boardsLockKey, boardTicketsIndexKey, orgBoardsKey } from "@/lib/kv-keys";
import { matchesPrefix, newId, type Board } from "@/lib/boards";
import {
  applyBoardOps,
  planNewBoard,
  reorderIds,
  type BoardEffect,
  type BoardOp,
  type NewBoardInput,
  type OpError,
} from "@/lib/board-ops";
import { moveTicketsBetweenColumns } from "@/lib/tickets-store";
import { LEGACY_BOARDS, legacyBoardsFor } from "@/lib/board-templates";
import { getOrg } from "@/lib/org-store";
import { recordEvent } from "@/lib/events/log";
import type { Actor } from "@/lib/events/types";

// Each org's boards. Every function takes the caller's orgId (only ever from
// their session / user record), so nobody can reach another org's boards.
//
// Stored vs. original: an org that has never created or edited a board has no
// stored boards yet. It reads the original four (lib/board-templates.ts) —
// computed, never written — so this code works before any migration has run.
// The first board create / edit stores them (see ensureStoredBoards).

async function loadBoards(orgId: string): Promise<Board[]> {
  const ids = await kv.zrange<string[]>(orgBoardsKey(orgId), 0, -1);
  if (ids.length === 0) return originalBoards(orgId);

  const defs = await kv.mget<(Board | null)[]>(...ids.map((id) => boardDefKey(orgId, String(id))));
  return defs.filter((b): b is Board => b !== null);
}

async function originalBoards(orgId: string): Promise<Board[]> {
  const org = await getOrg(orgId);
  const counts: Record<string, number> = {};
  if (org?.kind === "personal") {
    await Promise.all(
      LEGACY_BOARDS.map(async (b) => {
        counts[b.id] = await kv.scard(boardTicketsIndexKey(orgId, b.id));
      })
    );
  }
  return legacyBoardsFor(org?.kind, counts);
}

// Every board, archived ones included, in tab order. Memoized per request, so a
// page that needs the tabs and the current board reads KV once.
export const listAllBoards = cache(loadBoards);

// The boards shown in the tabs (archived ones hidden).
export async function listBoards(orgId: string): Promise<Board[]> {
  return (await listAllBoards(orgId)).filter((b) => !b.archivedAt);
}

// By URL name. Archived boards are returned too; callers decide what they allow.
export async function getBoardBySlug(orgId: string, slug: string): Promise<Board | undefined> {
  return (await listAllBoards(orgId)).find((b) => b.slug === slug);
}

export async function getBoardById(orgId: string, id: string): Promise<Board | undefined> {
  return (await listAllBoards(orgId)).find((b) => b.id === id);
}

// By ticket prefix (the SUP in SUP-42), current or earlier.
export async function getBoardByPrefix(orgId: string, prefix: string): Promise<Board | undefined> {
  return (await listAllBoards(orgId)).find((b) => matchesPrefix(b, prefix));
}

// ---- writes ---------------------------------------------------------------------
// Board changes run one at a time per org (a short KV lock), so two people
// can't both take the same slug or prefix, or overwrite each other's edit.

// Long enough for the slowest change (removing a column on a board with
// thousands of tickets, done in batches); short enough that a crashed request
// doesn't block board edits for long.
const LOCK_TTL_MS = 60_000;

// Deletes the lock only if we still hold it (one atomic step, so we can never
// release a lock someone else took after ours expired).
const RELEASE_LOCK = `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end`;

async function withBoardsLock<T>(orgId: string, fn: () => Promise<T>): Promise<T | OpError> {
  const key = boardsLockKey(orgId);
  const token = crypto.randomUUID();
  const got = await kv.set(key, token, { nx: true, px: LOCK_TTL_MS });
  if (got !== "OK") {
    return { error: "Someone else is changing the boards right now. Try again in a moment.", status: 409 };
  }
  try {
    return await fn();
  } finally {
    await kv.eval(RELEASE_LOCK, [key], [token]);
  }
}

// Stores the org's original boards if it has none stored yet, and returns every
// board (uncached: this runs inside a write). Idempotent and race-safe: each
// write is NX, so running it twice — or from the migration script — is harmless.
export async function ensureStoredBoards(orgId: string): Promise<Board[]> {
  const ids = await kv.zrange<string[]>(orgBoardsKey(orgId), 0, -1);
  if (ids.length > 0) return loadBoards(orgId);

  const now = Date.now();
  const originals = await originalBoards(orgId);
  await Promise.all(
    originals.map((b) => kv.set(boardDefKey(orgId, b.id), { ...b, createdAt: now, updatedAt: now }, { nx: true }))
  );
  if (originals.length > 0) {
    const [first, ...rest] = originals.map((b, i) => ({ score: i, member: b.id }));
    await kv.zadd(orgBoardsKey(orgId), { nx: true }, first, ...rest);
  }
  return loadBoards(orgId);
}

async function nextPosition(orgId: string): Promise<number> {
  const last = await kv.zrange<(string | number)[]>(orgBoardsKey(orgId), -1, -1, { withScores: true });
  return last.length === 2 ? Number(last[1]) + 1 : 0;
}

// Creates a board from a template (see planNewBoard for the rules).
export async function createBoard(orgId: string, input: NewBoardInput, actor: Actor): Promise<Board | OpError> {
  return withBoardsLock(orgId, async () => {
    const existing = await ensureStoredBoards(orgId);
    const board = planNewBoard(existing, input, {
      id: newId("b", existing.map((b) => b.id)),
      now: Date.now(),
      actorId: actor.userId,
    });
    if ("error" in board) return board;

    await kv.set(boardDefKey(orgId, board.id), board);
    await kv.zadd(orgBoardsKey(orgId), { score: await nextPosition(orgId), member: board.id });
    await recordEvent(orgId, actor, { type: "board.created", board: { id: board.id, title: board.title } });
    return board;
  });
}

async function runEffect(orgId: string, board: Board, effect: BoardEffect, actor: Actor): Promise<void> {
  if (effect.kind === "moveTickets") await moveTicketsBetweenColumns(orgId, board, effect.from, effect.to, actor);
}

// Applies edit operations to a board (see applyBoardOps). `expectedVersion` is
// the version the editor started from; if someone saved in between, the edit is
// refused rather than silently overwriting theirs. Ticket moves run before the
// definition is saved, so a failure part-way leaves a valid board that can
// simply be edited again.
export async function updateBoard(
  orgId: string,
  boardId: string,
  ops: BoardOp[],
  expectedVersion: number | undefined,
  actor: Actor
): Promise<Board | OpError> {
  return withBoardsLock(orgId, async () => {
    const boards = await ensureStoredBoards(orgId);
    const board = boards.find((b) => b.id === boardId);
    if (!board) return { error: "Board not found.", status: 404 };
    if (expectedVersion !== undefined && expectedVersion !== board.version) {
      return { error: "Someone else changed this board. Reload to see their changes, then try again.", status: 409 };
    }

    const result = applyBoardOps(board, ops, { others: boards.filter((b) => b.id !== boardId), now: Date.now() });
    if ("error" in result) return result;

    for (const effect of result.effects) await runEffect(orgId, board, effect, actor);
    await kv.set(boardDefKey(orgId, boardId), result.board);
    await recordEvent(orgId, actor, {
      type: "board.changed",
      board: { id: boardId, title: result.board.title },
      ops: [...new Set(ops.map((o) => o.op))],
    });
    return result.board;
  });
}

// Sets the tab order. `ids` must list every board (archived ones included).
export async function reorderBoards(orgId: string, ids: unknown): Promise<Board[] | OpError> {
  return withBoardsLock(orgId, async () => {
    const boards = await ensureStoredBoards(orgId);
    const order = reorderIds(boards.map((b) => b.id), ids);
    if ("error" in order) return order;
    const [first, ...rest] = order.map((member, score) => ({ score, member }));
    await kv.zadd(orgBoardsKey(orgId), first, ...rest);
    return loadBoards(orgId);
  });
}
