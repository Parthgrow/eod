// Board changes as pure functions: given the org's current boards and the
// request, work out the new board definition (or say why not). No KV here —
// lib/boards-store.ts loads, calls these, and saves. Every result passes
// validateBoard(), so a bad definition can never be stored.

import {
  isValidPrefix,
  isValidSlug,
  matchesPrefix,
  MAX_BOARDS,
  slugify,
  suggestPrefix,
  validateBoard,
  type Board,
} from "@/lib/boards";
import { getTemplate } from "@/lib/board-templates";

export type OpError = { error: string; status?: number };

export function slugTaken(boards: Board[], slug: string, exceptId?: string): boolean {
  return boards.some((b) => b.id !== exceptId && b.slug === slug);
}

// Current and earlier prefixes are both reserved, so an old id like SUP-42 can
// never start pointing at a different board.
export function prefixTaken(boards: Board[], prefix: string, exceptId?: string): boolean {
  return boards.some((b) => b.id !== exceptId && matchesPrefix(b, prefix));
}

function uniqueSlug(boards: Board[], base: string): string {
  const root = base || "board";
  if (!slugTaken(boards, root)) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root.slice(0, 36)}-${n}`;
    if (!slugTaken(boards, candidate)) return candidate;
  }
}

function uniquePrefix(boards: Board[], base: string): string {
  if (!prefixTaken(boards, base)) return base;
  const root = base.slice(0, 5);
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (!prefixTaken(boards, root + letter)) return root + letter;
  }
  for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      const candidate = root.slice(0, 4) + a + b;
      if (!prefixTaken(boards, candidate)) return candidate;
    }
  }
  return root; // unreachable in practice (30-board cap); validation would catch it
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export type NewBoardInput = { title?: unknown; template?: unknown; slug?: unknown; prefix?: unknown };

// A new board from a template. Slug and prefix are optional: left out, they are
// derived from the title and made unique; given, they must be free.
export function planNewBoard(
  existing: Board[],
  input: NewBoardInput,
  ctx: { id: string; now: number; actorId: string }
): Board | OpError {
  const title = text(input.title).replace(/\s+/g, " ");
  if (!title) return { error: "Board title is required." };
  if (existing.length >= MAX_BOARDS) return { error: `A workspace can have at most ${MAX_BOARDS} boards.` };

  const templateId = text(input.template) || "kanban";
  const template = getTemplate(templateId);
  if (!template) return { error: `Unknown template "${templateId}".` };

  let slug = text(input.slug).toLowerCase();
  if (slug) {
    if (!isValidSlug(slug)) return { error: "The URL name can only use lowercase letters, numbers and dashes." };
    if (slugTaken(existing, slug)) return { error: `Another board already uses /board/${slug}.`, status: 409 };
  } else {
    slug = uniqueSlug(existing, slugify(title));
  }

  let prefix = text(input.prefix).toUpperCase();
  if (prefix) {
    if (!isValidPrefix(prefix)) return { error: "The ticket prefix must be 2–6 capital letters, e.g. SUP." };
    if (prefixTaken(existing, prefix)) return { error: `The prefix ${prefix} is already used by another board.`, status: 409 };
  } else {
    prefix = uniquePrefix(existing, suggestPrefix(title));
  }

  const board: Board = {
    id: ctx.id,
    slug,
    title,
    prefix,
    ...structuredClone(template.shape),
    version: 1,
    createdAt: ctx.now,
    createdBy: ctx.actorId,
    updatedAt: ctx.now,
  };
  const invalid = validateBoard(board);
  return invalid ? { error: invalid } : board;
}
