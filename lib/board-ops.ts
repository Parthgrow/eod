// Board changes as pure functions: given the org's current boards and the
// request, work out the new board definition (or say why not). No KV here —
// lib/boards-store.ts loads, calls these, and saves. Every result passes
// validateBoard(), so a bad definition can never be stored.

import {
  isValidPrefix,
  isValidSlug,
  matchesPrefix,
  MAX_BOARDS,
  newId,
  slugify,
  suggestPrefix,
  validateBoard,
  type Board,
  type FieldDef,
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
  const free = (s: string) => isValidSlug(s) && !slugTaken(boards, s);
  if (free(root)) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root.slice(0, 36)}-${n}`;
    if (free(candidate)) return candidate;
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

// ---- editing a board ----------------------------------------------------------
//
// An edit is a list of small operations applied in order to a copy of the
// board. Ids never change: renaming a column, field or option only changes its
// label, so no ticket needs rewriting. The few operations that do touch tickets
// (removing a column) come back as `effects` for the store to carry out.

export type FieldInput = { label: string; type: FieldDef["type"]; required?: boolean; options?: string[] };

export type BoardOp =
  | { op: "rename"; title: string }
  | { op: "setSlug"; slug: string }
  | { op: "setPrefix"; prefix: string }
  | { op: "setFeatures"; conversation?: boolean; payloads?: boolean }
  | { op: "addColumn"; label: string }
  | { op: "renameColumn"; id: string; label: string }
  | { op: "reorderColumns"; ids: string[] }
  | { op: "removeColumn"; id: string; moveTo: string } // its tickets move to `moveTo`
  | { op: "setInitialStatus"; id: string }
  | { op: "addField"; field: FieldInput }
  | { op: "updateField"; id: string; label?: string; required?: boolean }
  | { op: "setOptions"; id: string; options: { id?: string; label: string }[] } // select fields; keep ids to keep values
  | { op: "archiveField"; id: string }
  | { op: "restoreField"; id: string }
  | { op: "archive" }
  | { op: "restore" };

export type BoardEffect = { kind: "moveTickets"; from: string; to: string };

// Archiving / restoring a board is its own permission; everything else is "edit".
export function opAction(op: BoardOp): "board.edit" | "board.archive" {
  return op.op === "archive" || op.op === "restore" ? "board.archive" : "board.edit";
}

// A readable, stable id from a label ("In review" -> "in_review"), or a random
// one if that's taken or empty.
function idFromLabel(label: string, taken: string[], fallbackPrefix: string): string {
  const base = slugify(label).replace(/-/g, "_").slice(0, 30);
  return base && !taken.includes(base) ? base : newId(fallbackPrefix, taken);
}

const str = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

function applyOne(
  b: Board,
  op: BoardOp,
  others: Board[],
  activeCount: number,
  effects: BoardEffect[],
  now: number
): OpError | null {
  const column = (id: string) => b.columns.find((c) => c.id === id);
  const field = (id: string) => b.fields.find((f) => f.id === id);

  switch (op.op) {
    case "rename":
      b.title = str(op.title);
      return null;
    case "setSlug": {
      const slug = str(op.slug).toLowerCase();
      if (!isValidSlug(slug)) return { error: "The URL name can only use lowercase letters, numbers and dashes." };
      if (slugTaken(others, slug)) return { error: `Another board already uses /board/${slug}.`, status: 409 };
      b.slug = slug;
      return null;
    }
    case "setPrefix": {
      const prefix = str(op.prefix).toUpperCase();
      if (prefix === b.prefix) return null;
      if (!isValidPrefix(prefix)) return { error: "The ticket prefix must be 2–6 capital letters, e.g. SUP." };
      if (prefixTaken(others, prefix)) return { error: `The prefix ${prefix} is already used by another board.`, status: 409 };
      // The old prefix stays reserved for this board, so SUP-42 keeps working.
      const aliases = new Set([...(b.prefixAliases ?? []), b.prefix]);
      aliases.delete(prefix);
      b.prefix = prefix;
      b.prefixAliases = [...aliases];
      return null;
    }
    case "setFeatures":
      // Turning a feature off hides it; messages / payloads already saved are kept.
      if (typeof op.conversation === "boolean") b.features.conversation = op.conversation;
      if (typeof op.payloads === "boolean") b.features.payloads = op.payloads;
      return null;
    case "addColumn": {
      const label = str(op.label);
      b.columns.push({ id: idFromLabel(label, b.columns.map((c) => c.id), "c"), label });
      return null;
    }
    case "renameColumn": {
      const c = column(op.id);
      if (!c) return { error: "That column doesn't exist." };
      c.label = str(op.label);
      return null;
    }
    case "reorderColumns": {
      const ids = Array.isArray(op.ids) ? op.ids : [];
      const same = ids.length === b.columns.length && new Set(ids).size === ids.length && ids.every((id) => column(id));
      if (!same) return { error: "Reorder must list every column exactly once." };
      b.columns = ids.map((id) => column(id)!);
      return null;
    }
    case "removeColumn": {
      if (!column(op.id)) return { error: "That column doesn't exist." };
      if (op.moveTo === op.id || !column(op.moveTo)) return { error: "Pick another column to move its tickets to." };
      b.columns = b.columns.filter((c) => c.id !== op.id);
      if (b.initialStatus === op.id) b.initialStatus = op.moveTo;
      effects.push({ kind: "moveTickets", from: op.id, to: op.moveTo });
      return null;
    }
    case "setInitialStatus":
      if (!column(op.id)) return { error: "That column doesn't exist." };
      b.initialStatus = op.id;
      return null;
    case "addField": {
      const input = op.field ?? ({} as FieldInput);
      const label = str(input.label);
      const id = newId("f", b.fields.map((f) => f.id));
      const base = { id, label, ...(input.required ? { required: true } : {}) };
      switch (input.type) {
        case "select": {
          const labels = (Array.isArray(input.options) ? input.options : []).map(str).filter(Boolean);
          const optionIds: string[] = [];
          const options = labels.map((l) => {
            const oid = newId("o", optionIds);
            optionIds.push(oid);
            return { id: oid, label: l };
          });
          b.fields.push({ ...base, type: "select", options });
          return null;
        }
        case "text":
        case "tags":
        case "member":
        case "project":
          b.fields.push({ ...base, type: input.type });
          return null;
        default:
          return { error: `Unknown field type "${String(input.type)}".` };
      }
    }
    case "updateField": {
      const f = field(op.id);
      if (!f) return { error: "That field doesn't exist." };
      if (op.label !== undefined) f.label = str(op.label);
      if (op.required !== undefined) {
        if (op.required) f.required = true;
        else delete f.required;
      }
      return null;
    }
    case "setOptions": {
      const f = field(op.id);
      if (!f || f.type !== "select") return { error: "Options can only be set on a select field." };
      const list = Array.isArray(op.options) ? op.options : [];
      const known = new Set(f.options.map((o) => o.id));
      const taken = [...known];
      f.options = list
        .map((o) => ({ id: o?.id && known.has(o.id) ? o.id : "", label: str(o?.label) }))
        .filter((o) => o.label)
        .map((o) => {
          if (o.id) return o;
          const id = newId("o", taken);
          taken.push(id);
          return { id, label: o.label };
        });
      return null;
    }
    case "archiveField": {
      const f = field(op.id);
      if (!f) return { error: "That field doesn't exist." };
      f.archivedAt = now;
      return null;
    }
    case "restoreField": {
      const f = field(op.id);
      if (!f) return { error: "That field doesn't exist." };
      delete f.archivedAt;
      return null;
    }
    case "archive":
      if (!b.archivedAt && activeCount <= 1) return { error: "You can't archive the only board." };
      b.archivedAt = b.archivedAt ?? now;
      return null;
    case "restore":
      delete b.archivedAt;
      return null;
    default:
      return { error: `Unknown operation "${(op as { op?: unknown }).op}".` };
  }
}

// Applies `ops` in order to a copy of `board`. `others` are the org's other
// boards (for slug / prefix uniqueness). Returns the new definition (version
// bumped) and what must happen to tickets, or the first error.
export function applyBoardOps(
  board: Board,
  ops: BoardOp[],
  ctx: { others: Board[]; now: number }
): { board: Board; effects: BoardEffect[] } | OpError {
  if (!Array.isArray(ops) || ops.length === 0) return { error: "Nothing to change." };
  if (ops.length > 50) return { error: "Too many changes at once." };

  const draft = structuredClone(board) as Board;
  const effects: BoardEffect[] = [];
  const activeCount = ctx.others.filter((b) => !b.archivedAt).length + (board.archivedAt ? 0 : 1);
  for (const op of ops) {
    if (!op || typeof op !== "object") return { error: "Invalid operation." };
    const failed = applyOne(draft, op, ctx.others, activeCount, effects, ctx.now);
    if (failed) return failed;
  }

  draft.version = board.version + 1;
  draft.updatedAt = ctx.now;
  const invalid = validateBoard(draft);
  return invalid ? { error: invalid } : { board: draft, effects };
}

// Moves a board to a new position in the tab order. Returns the full id order.
export function reorderIds(current: string[], ids: unknown): string[] | OpError {
  if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== ids.length) {
    return { error: "Reorder must list every board exactly once." };
  }
  if (!ids.every((id) => typeof id === "string" && current.includes(id))) {
    return { error: "Reorder must list every board exactly once." };
  }
  return ids as string[];
}
