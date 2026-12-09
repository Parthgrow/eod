// The board model. Boards are data: each org's boards are stored in KV
// (lib/boards-store.ts) and created / edited by members. This module is pure —
// types and helpers only, no KV — so the browser and the MCP server can use it.
//
// Ids vs labels: a board's `id`, its column ids and its field ids are set once
// and never change (tickets store them). Titles, slugs, prefixes and labels are
// free to change.

export type Column = { id: string; label: string };

export type SelectOption = { id: string; label: string };

type FieldBase = {
  id: string; // fixed forever; tickets store values under it
  label: string;
  required?: boolean;
  archivedAt?: number; // hidden from forms and cards, values kept on tickets
};

// A board's own fields. Title, description, status, priority and assignee are
// built in on every board and are not listed here.
export type FieldDef =
  | (FieldBase & { type: "text" })
  | (FieldBase & { type: "select"; options: SelectOption[] }) // fixed list, set in board settings
  | (FieldBase & { type: "tags"; defaults?: string[] }) // multi-select; the list grows from use
  | (FieldBase & { type: "member" }) // stores a userId
  | (FieldBase & { type: "project" }); // stores a projectId (projects are org-wide)

export type FieldType = FieldDef["type"];

export const FIELD_TYPES: readonly FieldType[] = ["text", "select", "tags", "member", "project"];

export type BoardFeatures = { conversation: boolean; payloads: boolean };

export type Board = {
  id: string; // internal, used in KV keys (e.g. "integrations"); never changes
  slug: string; // URL name (e.g. "api"); unique per org
  title: string;
  prefix: string; // human ticket id prefix, e.g. "SUP" -> SUP-42; unique per org
  prefixAliases?: string[]; // earlier prefixes, so old ids like SUP-42 keep resolving
  columns: Column[]; // array order = display order
  initialStatus: string; // a column id
  fields: FieldDef[];
  features: BoardFeatures; // extra sections in the ticket side panel
  version: number; // bumped on every edit; guards against lost updates
  createdAt: number;
  createdBy?: string; // userId; absent for the boards seeded from the old catalog
  updatedAt: number;
  archivedAt?: number; // hidden from the tabs; tickets are kept
};

// Ticket priority — built in, optional, same three levels on every board.
export const PRIORITIES = ["p1", "p2", "p3"] as const;

// The human-facing ticket id, e.g. "SUP-42". Empty until the ticket has a number.
export function ticketLabel(board: Pick<Board, "prefix">, ticket: { number?: number }): string {
  return ticket.number ? `${board.prefix}-${ticket.number}` : "";
}

export function isColumn(board: Board, statusId: string): boolean {
  return board.columns.some((c) => c.id === statusId);
}

// The fields forms and cards show (archived ones are hidden, their data kept).
export function activeFields(board: Board): FieldDef[] {
  return board.fields.filter((f) => !f.archivedAt);
}

export function getField(board: Board, fieldId: string): FieldDef | undefined {
  return board.fields.find((f) => f.id === fieldId);
}

export function tagFields(board: Board): Extract<FieldDef, { type: "tags" }>[] {
  return activeFields(board).filter((f): f is Extract<FieldDef, { type: "tags" }> => f.type === "tags");
}

// True if the board answers to this prefix, current or earlier (case-insensitive).
export function matchesPrefix(board: Board, prefix: string): boolean {
  const p = prefix.toUpperCase();
  return board.prefix.toUpperCase() === p || (board.prefixAliases ?? []).some((a) => a.toUpperCase() === p);
}

// ---- naming rules ------------------------------------------------------------

export const MAX_BOARD_TITLE = 40;
export const MAX_LABEL = 40;
export const MAX_COLUMNS = 12;
export const MAX_FIELDS = 15;
export const MAX_OPTIONS = 30;
export const MAX_BOARDS = 30;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PREFIX_RE = /^[A-Z]{2,6}$/;

// "Sales & Leads" -> "sales-leads".
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

// "Sales & Leads" -> "SAL"; "Customer Onboarding" -> "CO". A suggestion only.
export function suggestPrefix(title: string): string {
  const words = title.toUpperCase().match(/[A-Z]+/g) ?? [];
  if (words.length >= 2) return words.slice(0, 4).map((w) => w[0]).join("").padEnd(2, "X");
  return (words[0] ?? "TK").slice(0, 3).padEnd(2, "X");
}

// Slugs that would collide with fixed routes (/api/boards/order, /boards/new).
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(["order", "new", "settings"]);

export function isValidSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 40 && SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug);
}

export function isValidPrefix(prefix: string): boolean {
  return PREFIX_RE.test(prefix);
}

// A short random id for new columns / fields / options. Unique within its board.
export function newId(prefix: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (;;) {
    const id = `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
    if (!used.has(id)) return id;
  }
}

// ---- invariants --------------------------------------------------------------

// Every rule a stored board must satisfy. Board writes (create / edit) run this
// before saving, so a bad definition can never reach KV.
export function validateBoard(board: Board): string | null {
  const title = board.title.trim();
  if (!title) return "Board title is required.";
  if (title.length > MAX_BOARD_TITLE) return `Board titles can be at most ${MAX_BOARD_TITLE} characters.`;
  if (!isValidSlug(board.slug)) return "The URL name can only use lowercase letters, numbers and dashes (and can't be order, new or settings).";
  if (!isValidPrefix(board.prefix)) return "The ticket prefix must be 2–6 capital letters, e.g. SUP.";

  if (board.columns.length === 0) return "A board needs at least one column.";
  if (board.columns.length > MAX_COLUMNS) return `A board can have at most ${MAX_COLUMNS} columns.`;
  const columnIds = new Set<string>();
  const columnLabels = new Set<string>();
  for (const c of board.columns) {
    const label = c.label.trim();
    if (!c.id) return "Every column needs an id.";
    if (!label) return "Column names can't be empty.";
    if (label.length > MAX_LABEL) return `Column names can be at most ${MAX_LABEL} characters.`;
    if (columnIds.has(c.id)) return `Duplicate column id "${c.id}".`;
    if (columnLabels.has(label.toLowerCase())) return `There are two columns called "${label}".`;
    columnIds.add(c.id);
    columnLabels.add(label.toLowerCase());
  }
  if (!columnIds.has(board.initialStatus)) return "New tickets must start in one of the board's columns.";

  if (board.fields.length > MAX_FIELDS) return `A board can have at most ${MAX_FIELDS} fields.`;
  const fieldIds = new Set<string>();
  const fieldLabels = new Set<string>();
  for (const f of board.fields) {
    const label = f.label.trim();
    if (!f.id) return "Every field needs an id.";
    if (RESERVED_FIELD_IDS.has(f.id)) return `"${f.id}" is reserved for a built-in field.`;
    if (!FIELD_TYPES.includes(f.type)) return `Unknown field type "${f.type}".`;
    if (!label) return "Field names can't be empty.";
    if (label.length > MAX_LABEL) return `Field names can be at most ${MAX_LABEL} characters.`;
    if (fieldIds.has(f.id)) return `Duplicate field id "${f.id}".`;
    fieldIds.add(f.id);
    if (!f.archivedAt) {
      if (fieldLabels.has(label.toLowerCase()) || BUILT_IN_LABELS.has(label.toLowerCase())) {
        return `There's already a field called "${label}".`;
      }
      fieldLabels.add(label.toLowerCase());
    }
    if (f.type === "select") {
      if (f.options.length === 0) return `"${label}" needs at least one option.`;
      if (f.options.length > MAX_OPTIONS) return `"${label}" can have at most ${MAX_OPTIONS} options.`;
      const optionIds = new Set<string>();
      const optionLabels = new Set<string>();
      for (const o of f.options) {
        const ol = o.label.trim();
        if (!o.id || !ol) return `Options of "${label}" need a name.`;
        if (ol.length > MAX_LABEL) return `Option names can be at most ${MAX_LABEL} characters.`;
        if (optionIds.has(o.id) || optionLabels.has(ol.toLowerCase())) return `"${label}" has a duplicate option "${ol}".`;
        optionIds.add(o.id);
        optionLabels.add(ol.toLowerCase());
      }
    }
  }
  return null;
}

// Built-in ticket properties. A board field can't reuse these ids (they would
// collide in older tickets that stored fields at the top level) or labels.
const RESERVED_FIELD_IDS = new Set([
  "id", "boardId", "title", "description", "status", "priority", "assigneeId",
  "createdAt", "updatedAt", "createdBy", "fields", "number", "messageCount", "payloadCount",
]);
const BUILT_IN_LABELS = new Set(["title", "description", "status", "priority", "assignee"]);
