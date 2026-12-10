// A ticket is the atomic unit of work. One type across all boards: the built-in
// properties every ticket has, plus `fields` — the values of its board's own
// fields (lib/boards.ts), keyed by field id.

import type { Board, FieldDef } from "@/lib/boards";

// text / select (option id) / member (userId) / project (projectId) are strings;
// tags are a list of tag ids.
export type FieldValue = string | string[];

export type Ticket = {
  id: string;
  boardId: string;
  title: string;
  description?: string; // freeform notes; optional on every board
  status: string; // one of the board's column ids
  priority?: string; // built in, optional: p1 / p2 / p3 (older support tickets may hold low/medium/high)
  assigneeId?: string; // built in, optional: an org member's userId
  fields?: Record<string, FieldValue>; // board field id -> value; absent / blank values are left out
  createdAt: number;
  updatedAt: number;
  createdBy?: string; // userId — set from session on create, never shown in UI
  // Derived, not stored in the ticket JSON: the store merges these in from the
  // per-board meta hash when tickets are listed / created.
  number?: number; // per-board sequence, shown as e.g. SUP-42
  messageCount?: number;
  payloadCount?: number;
};

// Tickets written before boards became data kept their board's field values at
// the top level (`provider`, `projectId`, `tags`). The original boards use those
// names as field ids, so moving any top-level value whose key is one of the
// board's field ids into `fields` reads old and new tickets the same way — no
// data migration needed. Writes always use the new shape.
export function normalizeTicket(raw: Ticket, board: Board): Ticket {
  const legacyKeys = board.fields.map((f) => f.id).filter((id) => id in raw);
  if (legacyKeys.length === 0) return raw;

  const ticket = { ...raw } as Ticket & Record<string, unknown>;
  const fields: Record<string, FieldValue> = { ...raw.fields };
  for (const id of legacyKeys) {
    const value = ticket[id];
    delete ticket[id];
    if (fields[id] === undefined && isFieldValue(value) && !isBlank(value)) fields[id] = value;
  }
  if (Object.keys(fields).length > 0) ticket.fields = fields;
  else delete ticket.fields;
  return ticket;
}

function isFieldValue(v: unknown): v is FieldValue {
  return typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"));
}

export function isBlank(v: FieldValue | undefined): boolean {
  return v === undefined || (Array.isArray(v) ? v.length === 0 : v.trim() === "");
}

// A field's value on a ticket, as stored (ids, not names).
export function fieldValue(ticket: Ticket, field: Pick<FieldDef, "id">): FieldValue | undefined {
  return ticket.fields?.[field.id];
}

export function fieldText(ticket: Ticket, field: Pick<FieldDef, "id">): string {
  const v = fieldValue(ticket, field);
  return typeof v === "string" ? v : "";
}

export function fieldList(ticket: Ticket, field: Pick<FieldDef, "id">): string[] {
  const v = fieldValue(ticket, field);
  return Array.isArray(v) ? v : [];
}

// A note in a ticket's conversation. "request" = what the other side asked,
// "response" = what we replied.
export type TicketMessage = {
  id: string;
  ticketId: string;
  kind: "request" | "response";
  body: string;
  authorId: string;
  authorEmail: string;
  createdAt: number;
  editedAt?: number;
};

// One API request/response pair attached to a ticket. Bodies are raw text (often
// JSON, but not always), so nothing is parsed on the way in.
export type TicketPayload = {
  id: string;
  ticketId: string;
  request: { body: string; method?: string; url?: string };
  response: { body: string; status?: number };
  createdBy?: string; // userId — server-side only, stripped before it reaches the browser
  createdAt: number;
  updatedAt?: number;
};

export function toClientPayload(payload: TicketPayload): TicketPayload {
  const copy = { ...payload };
  delete copy.createdBy;
  return copy;
}

// One entry in a board's tag catalog. `id` is the lowercased, dashed name
// ("Rich Pay" -> "rich-pay"), so the same name can't be added twice.
export type Tag = {
  id: string;
  name: string;
  createdAt: number;
  createdBy?: string; // userId; absent for the board's seeded defaults
};

// createdBy is tracked server-side but never shown; strip it before a ticket
// crosses to the browser, so it isn't even present in the client payload.
export function toClientTicket(ticket: Ticket): Ticket {
  const copy = { ...ticket };
  delete copy.createdBy;
  return copy;
}
