import "server-only";
import { kv } from "@vercel/kv";
import { fieldTagsKey } from "@/lib/kv-keys";
import type { Board, FieldDef } from "@/lib/boards";
import type { Tag } from "@/lib/tickets";
import type { StoreError } from "@/lib/tickets-store";

// The tag list behind a board's tags field, scoped to an org. Tickets store tag
// *ids*; names are resolved from this list when shown. A board can have several
// tags fields, each with its own list.

export type TagField = Extract<FieldDef, { type: "tags" }>;

export const MAX_TAG_NAME = 30;
export const MAX_TAGS_PER_FIELD = 50;
export const MAX_TAGS_PER_TICKET = 10;

// "Rich Pay" -> "rich-pay". The id doubles as a case-insensitive uniqueness key.
export function tagIdFor(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// The board's tags field with this id, or its first tags field when no id is
// given (older callers and the MCP tools predate several tags fields).
export function resolveTagField(board: Board, fieldId?: string | null): TagField | StoreError {
  const tagFields = board.fields.filter((f): f is TagField => f.type === "tags" && !f.archivedAt);
  const field = fieldId ? tagFields.find((f) => f.id === fieldId) : tagFields[0];
  if (field) return field;
  return fieldId
    ? { error: `The ${board.title} board has no tags field "${fieldId}".`, status: 404 }
    : { error: `The ${board.title} board doesn't use tags.`, status: 404 };
}

// Lists the tags, seeding the field's defaults the first time. HSETNX keeps the
// seed race-safe and never overwrites a tag that already exists.
export async function listTags(orgId: string, board: Board, field: TagField): Promise<Tag[]> {
  const key = fieldTagsKey(orgId, board.id, field.id);

  let all = await kv.hgetall<Record<string, Tag>>(key);
  if ((!all || Object.keys(all).length === 0) && field.defaults?.length) {
    const now = Date.now();
    await Promise.all(
      field.defaults.map((name, i) => {
        const tag: Tag = { id: tagIdFor(name), name, createdAt: now + i };
        return kv.hsetnx(key, tag.id, tag);
      })
    );
    all = await kv.hgetall<Record<string, Tag>>(key);
  }

  return Object.values(all ?? {}).sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
}

// Every tags field's list on a board, keyed by field id.
export async function listBoardTags(orgId: string, board: Board): Promise<Record<string, Tag[]>> {
  const fields = board.fields.filter((f): f is TagField => f.type === "tags" && !f.archivedAt);
  const lists = await Promise.all(fields.map((f) => listTags(orgId, board, f)));
  return Object.fromEntries(fields.map((f, i) => [f.id, lists[i]]));
}

// Adds a tag, or returns the existing one with the same name (case-insensitive),
// so "create" from a picker is always safe to call.
export async function createTag(
  orgId: string,
  board: Board,
  field: TagField,
  rawName: unknown,
  createdBy: string
): Promise<{ tag: Tag; created: boolean } | StoreError> {
  const name = typeof rawName === "string" ? rawName.trim().replace(/\s+/g, " ") : "";
  if (!name) return { error: "Tag name is required." };
  if (name.length > MAX_TAG_NAME) return { error: `Tag names can be at most ${MAX_TAG_NAME} characters.` };
  const id = tagIdFor(name);
  if (!id) return { error: "Tag names need at least one letter or number." };

  const existing = await listTags(orgId, board, field); // also seeds defaults
  const same = existing.find((t) => t.id === id);
  if (same) return { tag: same, created: false };
  if (existing.length >= MAX_TAGS_PER_FIELD) {
    return { error: `${field.label} can have at most ${MAX_TAGS_PER_FIELD} tags.` };
  }

  const key = fieldTagsKey(orgId, board.id, field.id);
  const tag: Tag = { id, name, createdAt: Date.now(), createdBy };
  const won = await kv.hsetnx(key, id, tag);
  if (!won) {
    // Someone added the same name a moment ago; return theirs.
    const theirs = await kv.hget<Tag>(key, id);
    if (theirs) return { tag: theirs, created: false };
  }
  return { tag, created: true };
}

// Validates a ticket's tag list against the field's tags. Accepts tag ids or
// names (names are matched case-insensitively). Returns unique ids in list order.
export async function resolveTagIds(
  orgId: string,
  board: Board,
  field: TagField,
  raw: unknown
): Promise<string[] | StoreError> {
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) {
    return { error: `${field.label} must be a list of tag names or ids.` };
  }

  const catalog = await listTags(orgId, board, field);
  const wanted = new Set<string>();
  for (const value of raw as string[]) {
    const id = tagIdFor(value);
    if (!id) continue;
    if (!catalog.some((t) => t.id === id)) {
      return { error: `Unknown ${field.label} tag "${value}". Add it to the board first.` };
    }
    wanted.add(id);
  }
  if (wanted.size > MAX_TAGS_PER_TICKET) {
    return { error: `A ticket can have at most ${MAX_TAGS_PER_TICKET} ${field.label} tags.` };
  }
  return catalog.filter((t) => wanted.has(t.id)).map((t) => t.id);
}
