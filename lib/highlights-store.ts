import "server-only";
import { kv } from "@vercel/kv";
import { boardHighlightsKey, boardTicketsIndexKey } from "@/lib/kv-keys";
import { HIGHLIGHT_LIMIT_MESSAGE, MAX_HIGHLIGHTS_PER_BOARD } from "@/lib/highlights";
import { ticketExists, type StoreError } from "@/lib/tickets-store";

// A user's highlighted cards on one board, oldest first. Personal to the user:
// the ticket JSON never changes and no activity event is recorded.
//
// Deleting a ticket doesn't touch anyone's highlights, so ids of deleted tickets
// are dropped here, on read. That way a deleted card never holds one of the slots.
export async function listHighlights(orgId: string, boardId: string, userId: string): Promise<string[]> {
  const key = boardHighlightsKey(orgId, boardId, userId);
  const ids = await kv.zrange<string[]>(key, 0, -1);
  if (ids.length === 0) return [];

  const exists = await kv.smismember(boardTicketsIndexKey(orgId, boardId), ids);
  const stale = ids.filter((_, i) => exists[i] !== 1);
  if (stale.length > 0) await kv.zrem(key, ...stale);
  return ids.filter((_, i) => exists[i] === 1);
}

// Turns one card's highlight on or off. Returns the user's highlights after the
// change, null when the ticket doesn't exist, or a 409 when they already have
// the maximum.
export async function setHighlight(
  orgId: string,
  boardId: string,
  userId: string,
  ticketId: string,
  highlighted: boolean
): Promise<{ highlighted: string[] } | StoreError | null> {
  const key = boardHighlightsKey(orgId, boardId, userId);

  if (!highlighted) {
    await kv.zrem(key, ticketId);
    return { highlighted: await listHighlights(orgId, boardId, userId) };
  }

  if (!(await ticketExists(orgId, boardId, ticketId))) return null;

  const current = await listHighlights(orgId, boardId, userId); // also prunes deleted tickets
  if (current.includes(ticketId)) return { highlighted: current };
  if (current.length >= MAX_HIGHLIGHTS_PER_BOARD) return { error: HIGHLIGHT_LIMIT_MESSAGE, status: 409 };

  // Two tabs can both pass the check above. Add first, then count: if this add
  // went over the limit, take it back.
  await kv.zadd(key, { score: Date.now(), member: ticketId });
  if ((await kv.zcard(key)) > MAX_HIGHLIGHTS_PER_BOARD) {
    await kv.zrem(key, ticketId);
    return { error: HIGHLIGHT_LIMIT_MESSAGE, status: 409 };
  }
  return { highlighted: [...current, ticketId] };
}
