import "server-only";
import { cache } from "react";
import { kv } from "@vercel/kv";
import { boardDefKey, boardTicketsIndexKey, orgBoardsKey } from "@/lib/kv-keys";
import { matchesPrefix, type Board } from "@/lib/boards";
import { LEGACY_BOARDS, legacyBoardsFor } from "@/lib/board-templates";
import { getOrg } from "@/lib/org-store";

// Each org's boards. Every function takes the caller's orgId (only ever from
// their session / user record), so nobody can reach another org's boards.
//
// Stored vs. original: an org that has never created or edited a board has no
// stored boards yet. It reads the original four (lib/board-templates.ts) —
// computed, never written — so this code works before any migration has run.
// The first board create / edit stores them (see storeOriginalBoards).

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
