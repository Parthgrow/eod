import "server-only";
import { kv } from "@vercel/kv";
import {
  boardTicketKey,
  boardTicketsIndexKey,
  orgMembersKey,
  projectKey,
  ticketMessagesKey,
  ticketMetaKey,
  ticketNumbersKey,
  ticketPayloadsKey,
  ticketSeqKey,
} from "@/lib/kv-keys";
import { activeFields, isColumn, PRIORITIES, type Board, type FieldDef } from "@/lib/boards";
import { findOrCreateProjectByName } from "@/lib/projects-store";
import { resolveTagIds } from "@/lib/tags-store";
import { recordEvent, recordEvents, listTicketHistory } from "@/lib/events/log";
import { columnLabel, ticketRef, ticketUpdateEvents } from "@/lib/events/diff";
import type { Actor, DomainEvent } from "@/lib/events/types";
import {
  normalizeTicket,
  type FieldValue,
  type Ticket,
  type TicketMessage,
  type TicketPayload,
} from "@/lib/tickets";

// Scoped to an organization AND a board: every function takes the caller's orgId
// (only ever from their session), so a user can't reach another org's tickets.

// A store error may carry the HTTP status the route should answer with.
export type StoreError = { error: string; status?: number };

const MAX_MESSAGE_LENGTH = 5000;
const MAX_MESSAGES_PER_TICKET = 200;
const MAX_PAYLOAD_BODY = 100_000;
const MAX_PAYLOADS_PER_TICKET = 50;
const MAX_TEXT_FIELD = 200;

// ---- numbering + counters ---------------------------------------------------
// Numbers and counts live in a per-board meta hash, not in the ticket JSON, so
// existing tickets are never rewritten and concurrent updates can't clobber them.

type Meta = Record<string, number>;

async function loadMeta(orgId: string, boardId: string): Promise<Meta> {
  return (await kv.hgetall<Meta>(ticketMetaKey(orgId, boardId))) ?? {};
}

// ticketId -> number (the 42 in SUP-42) for every numbered ticket on a board,
// in one read. Deleted tickets are gone from it.
export async function ticketNumbers(orgId: string, boardId: string): Promise<Map<string, number>> {
  const meta = await loadMeta(orgId, boardId);
  const out = new Map<string, number>();
  for (const [key, value] of Object.entries(meta)) {
    if (key.endsWith(":n")) out.set(key.slice(0, -2), Number(value));
  }
  return out;
}

// Idempotent + race-safe: the first writer of `{id}:n` wins, a loser adopts it.
async function assignNumber(orgId: string, boardId: string, id: string): Promise<number> {
  const metaKey = ticketMetaKey(orgId, boardId);
  const existing = await kv.hget<number>(metaKey, `${id}:n`);
  if (existing) return Number(existing);

  const candidate = await kv.incr(ticketSeqKey(orgId, boardId));
  const won = await kv.hsetnx(metaKey, `${id}:n`, candidate);
  if (!won) return Number(await kv.hget<number>(metaKey, `${id}:n`));

  await kv.hset(ticketNumbersKey(orgId, boardId), { [String(candidate)]: id });
  return candidate;
}

// A ticket as callers see it: current shape, number + counters, and a status
// that is always one of the board's columns. (A write racing a column removal
// can leave a ticket in a column that no longer exists; it then shows in the
// board's start column instead of disappearing, and moves on its next edit.)
function present(stored: Ticket, board: Board, meta: Meta): Ticket {
  const ticket = normalizeTicket(stored, board);
  const status = isColumn(board, ticket.status) ? ticket.status : board.initialStatus;
  return decorate(status === ticket.status ? ticket : { ...ticket, status }, meta);
}

function decorate(ticket: Ticket, meta: Meta): Ticket {
  const n = meta[`${ticket.id}:n`];
  return {
    ...ticket,
    ...(n ? { number: Number(n) } : {}),
    messageCount: Math.max(0, Number(meta[`${ticket.id}:m`] ?? 0)),
    payloadCount: Math.max(0, Number(meta[`${ticket.id}:p`] ?? 0)),
  };
}

export async function listTickets(orgId: string, board: Board): Promise<Ticket[]> {
  const ids = await kv.smembers<string[]>(boardTicketsIndexKey(orgId, board.id));
  if (!ids.length) return [];

  const [items, meta] = await Promise.all([
    Promise.all(ids.map((id) => kv.get<Ticket>(boardTicketKey(orgId, board.id, id)))),
    loadMeta(orgId, board.id),
  ]);

  const tickets = items.filter((t): t is Ticket => t !== null).sort((a, b) => a.createdAt - b.createdAt);

  // Tickets that predate numbering get one now, oldest first, so numbers follow
  // creation order. This only writes to the meta hashes, never to a ticket.
  for (const t of tickets) {
    if (!meta[`${t.id}:n`]) meta[`${t.id}:n`] = await assignNumber(orgId, board.id, t.id);
  }

  return tickets.map((t) => present(t, board, meta));
}

// One ticket with its number and counters, or null if it isn't on this board.
export async function getTicket(orgId: string, board: Board, id: string): Promise<Ticket | null> {
  const ticket = await kv.get<Ticket>(boardTicketKey(orgId, board.id, id));
  if (!ticket) return null;

  const meta = await loadMeta(orgId, board.id);
  if (!meta[`${id}:n`]) meta[`${id}:n`] = await assignNumber(orgId, board.id, id);
  return present(ticket, board, meta);
}

// Resolves a human ticket number (the 42 in SUP-42) to the ticket's id.
export async function getTicketIdByNumber(
  orgId: string,
  boardId: string,
  number: number
): Promise<string | null> {
  const id = await kv.hget<string>(ticketNumbersKey(orgId, boardId), String(number));
  return id ? String(id) : null;
}

// ---- field values -------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Turns one field's input into its stored value. `undefined` = blank (left out).
//   text    — the text
//   select  — an option id or label -> the option id
//   tags    — a list of tag ids or names -> tag ids
//   member  — a userId of an org member
//   project — a project id, or a name (found or created) -> the project id
async function resolveFieldValue(
  orgId: string,
  board: Board,
  field: FieldDef,
  raw: unknown,
  actorId: string
): Promise<{ value: FieldValue | undefined } | StoreError> {
  if (raw === undefined || raw === null) return { value: undefined };

  if (field.type === "tags") {
    if (raw === "") return { value: undefined }; // "" clears, like []
    const ids = await resolveTagIds(orgId, board, field, raw);
    if ("error" in ids) return ids;
    return { value: ids.length ? ids : undefined };
  }

  if (typeof raw !== "string") return { error: `${field.label} must be text.` };
  const value = raw.trim();
  if (!value) return { value: undefined };

  switch (field.type) {
    case "text":
      if (value.length > MAX_TEXT_FIELD) {
        return { error: `${field.label} can be at most ${MAX_TEXT_FIELD} characters.` };
      }
      return { value };
    case "select": {
      const v = value.toLowerCase();
      const option = field.options.find((o) => o.id === value || o.label.toLowerCase() === v);
      return option ? { value: option.id } : { error: `${field.label} is invalid.` };
    }
    case "member": {
      const ok = await kv.sismember(orgMembersKey(orgId), value);
      return ok ? { value } : { error: `${field.label} is not a valid member.` };
    }
    case "project": {
      if ((await kv.exists(projectKey(orgId, value))) === 1) return { value };
      // Otherwise it's a project *name*: reuse or create the project, store its id.
      const project = await findOrCreateProjectByName(orgId, value, actorId);
      return { value: project.id };
    }
  }
}

// Field input from a request: `fields` keyed by field id. Older clients sent the
// original boards' fields at the top level (`provider`, `projectId`, `tags`).
function fieldInput(board: Board, input: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(input.fields)) return input.fields;
  const out: Record<string, unknown> = {};
  for (const f of board.fields) if (f.id in input) out[f.id] = input[f.id];
  return out;
}

type FieldChanges = { set: Record<string, FieldValue>; clear: string[] };

// Validates field input against the board. On create every active field is
// checked (required ones must have a value); on update only the fields sent.
async function collectFields(
  orgId: string,
  board: Board,
  input: Record<string, unknown>,
  mode: "create" | "update",
  actorId: string
): Promise<FieldChanges | StoreError> {
  const changes: FieldChanges = { set: {}, clear: [] };

  if (mode === "update") {
    for (const id of Object.keys(input)) {
      const field = board.fields.find((f) => f.id === id);
      if (!field) return { error: `Unknown field "${id}".` };
      if (field.archivedAt) return { error: `${field.label} is archived and can't be changed.` };
    }
  }

  const fields = mode === "create" ? activeFields(board) : activeFields(board).filter((f) => f.id in input);
  for (const field of fields) {
    const result = await resolveFieldValue(orgId, board, field, input[field.id], actorId);
    if ("error" in result) return result;
    if (result.value === undefined) {
      if (field.required) return { error: `${field.label} is required.` };
      changes.clear.push(field.id);
    } else {
      changes.set[field.id] = result.value;
    }
  }
  return changes;
}

async function resolveAssignee(orgId: string, raw: unknown): Promise<{ value: string | undefined } | StoreError> {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { value: undefined };
  const ok = await kv.sismember(orgMembersKey(orgId), value);
  return ok ? { value } : { error: "Assignee is not a valid member." };
}

function resolvePriority(raw: unknown): { value: string | undefined } | StoreError {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { value: undefined };
  return (PRIORITIES as readonly string[]).includes(value) ? { value } : { error: "Priority is invalid." };
}

// ---- tickets -----------------------------------------------------------------

export async function createTicket(
  orgId: string,
  board: Board,
  input: Record<string, unknown>,
  actor: Actor
): Promise<Ticket | StoreError> {
  const createdBy = actor.userId;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) return { error: "Title is required." };

  const description = typeof input.description === "string" ? input.description.trim() : "";

  const priority = resolvePriority(input.priority);
  if ("error" in priority) return priority;
  const assignee = await resolveAssignee(orgId, input.assigneeId);
  if ("error" in assignee) return assignee;
  const fields = await collectFields(orgId, board, fieldInput(board, input), "create", createdBy);
  if ("error" in fields) return fields;

  const now = Date.now();
  const ticket: Ticket = {
    id: crypto.randomUUID(),
    boardId: board.id,
    title,
    ...(description ? { description } : {}),
    status: board.initialStatus,
    ...(priority.value ? { priority: priority.value } : {}),
    ...(assignee.value ? { assigneeId: assignee.value } : {}),
    ...(Object.keys(fields.set).length ? { fields: fields.set } : {}),
    createdAt: now,
    updatedAt: now,
    createdBy,
  };

  await Promise.all([
    kv.set(boardTicketKey(orgId, board.id, ticket.id), ticket),
    kv.sadd(boardTicketsIndexKey(orgId, board.id), ticket.id),
  ]);

  const number = await assignNumber(orgId, board.id, ticket.id);
  await recordEvent(orgId, actor, {
    type: "ticket.created",
    ticket: ticketRef(ticket),
    status: ticket.status,
    statusLabel: columnLabel(board, ticket.status),
    ...(ticket.priority ? { priority: ticket.priority } : {}),
    ...(ticket.assigneeId ? { assigneeId: ticket.assigneeId } : {}),
  });
  return { ...ticket, number, messageCount: 0, payloadCount: 0 };
}

// A ticket's editable properties. Only the keys present are touched, so the same
// call covers a column move (status) and an edit of anything else. A blank value
// ("" or []) clears an optional property.
export type TicketEdits = {
  status?: string;
  title?: string;
  description?: string;
  priority?: string;
  assigneeId?: string;
  fields?: Record<string, unknown>; // field id -> value (see resolveFieldValue)
};

export async function updateTicket(
  orgId: string,
  board: Board,
  id: string,
  edits: TicketEdits,
  actor: Actor
): Promise<Ticket | null | StoreError> {
  const patch: Partial<Ticket> = {};
  const clear: ("description" | "priority" | "assigneeId")[] = [];

  if (edits.status !== undefined) {
    if (!isColumn(board, edits.status)) return { error: "Invalid status." };
    patch.status = edits.status;
  }

  if (edits.title !== undefined) {
    const title = edits.title.trim();
    if (!title) return { error: "Title is required." };
    patch.title = title;
  }

  // An empty description means "remove it", so the key is dropped rather than
  // stored as "" — keeping absent and blank the same thing everywhere.
  if (edits.description !== undefined) {
    const description = edits.description.trim();
    if (description) patch.description = description;
    else clear.push("description");
  }

  if (edits.priority !== undefined) {
    const priority = resolvePriority(edits.priority);
    if ("error" in priority) return priority;
    if (priority.value) patch.priority = priority.value;
    else clear.push("priority");
  }

  if (edits.assigneeId !== undefined) {
    const assignee = await resolveAssignee(orgId, edits.assigneeId);
    if ("error" in assignee) return assignee;
    if (assignee.value) patch.assigneeId = assignee.value;
    else clear.push("assigneeId");
  }

  let fieldChanges: FieldChanges = { set: {}, clear: [] };
  if (edits.fields !== undefined) {
    if (!isRecord(edits.fields)) return { error: "Fields must be an object of field id to value." };
    const changes = await collectFields(orgId, board, edits.fields, "update", actor.userId);
    if ("error" in changes) return changes;
    fieldChanges = changes;
  }

  const fieldCount = Object.keys(fieldChanges.set).length + fieldChanges.clear.length;
  if (clear.length === 0 && fieldCount === 0 && Object.keys(patch).length === 0) {
    return { error: "Nothing to update." };
  }

  const stored = await kv.get<Ticket>(boardTicketKey(orgId, board.id, id));
  if (!stored) return null;
  // Writes always use the current shape; a status left in a removed column is
  // repaired to the start column, same as reads show it.
  const normalized = normalizeTicket(stored, board);
  const existing = isColumn(board, normalized.status) ? normalized : { ...normalized, status: board.initialStatus };

  const updated: Ticket = { ...existing, ...patch, updatedAt: Date.now() };
  for (const key of clear) delete updated[key];

  const fields: Record<string, FieldValue> = { ...existing.fields, ...fieldChanges.set };
  for (const fid of fieldChanges.clear) delete fields[fid];
  if (Object.keys(fields).length) updated.fields = fields;
  else delete updated.fields;

  await kv.set(boardTicketKey(orgId, board.id, id), updated);
  await recordEvents(orgId, actor, ticketUpdateEvents(existing, updated, board));
  return updated;
}

export async function removeTicket(orgId: string, boardId: string, id: string, actor: Actor): Promise<boolean> {
  const existing = await kv.get<Ticket>(boardTicketKey(orgId, boardId, id));
  if (!existing) return false;

  const metaKey = ticketMetaKey(orgId, boardId);
  const number = await kv.hget<number>(metaKey, `${id}:n`);

  await Promise.all([
    kv.del(boardTicketKey(orgId, boardId, id)),
    kv.srem(boardTicketsIndexKey(orgId, boardId), id),
    // Everything hanging off the ticket goes with it.
    kv.del(ticketMessagesKey(orgId, boardId, id), ticketPayloadsKey(orgId, boardId, id)),
    kv.hdel(metaKey, `${id}:n`, `${id}:m`, `${id}:p`),
    number ? kv.hdel(ticketNumbersKey(orgId, boardId), String(number)) : Promise.resolve(0),
  ]);
  await recordEvent(orgId, actor, { type: "ticket.deleted", ticket: ticketRef(existing) });
  return true;
}

// Moves every ticket in column `from` to column `to` (used when a column is
// removed; runs under the board lock). Reads in batches and writes in one
// pipeline per batch, so even a large board finishes well inside the lock's
// lifetime. Returns how many moved.
export async function moveTicketsBetweenColumns(
  orgId: string,
  board: Board,
  from: string,
  to: string,
  actor: Actor
): Promise<number> {
  const ids = (await kv.smembers<string[]>(boardTicketsIndexKey(orgId, board.id))).map(String);
  let moved = 0;
  const events: Parameters<typeof recordEvents>[2] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const keys = ids.slice(i, i + 100).map((id) => boardTicketKey(orgId, board.id, id));
    const stored = await kv.mget<(Ticket | null)[]>(...keys);
    const pipe = kv.pipeline();
    let writes = 0;
    stored.forEach((t, j) => {
      if (!t || t.status !== from) return;
      pipe.set(keys[j], { ...normalizeTicket(t, board), status: to, updatedAt: Date.now() });
      events.push({
        type: "ticket.status_changed",
        ticket: ticketRef(t),
        from,
        to,
        fromLabel: columnLabel(board, from),
        toLabel: columnLabel(board, to),
        cause: "column_removed",
      });
      writes++;
    });
    if (writes > 0) await pipe.exec();
    moved += writes;
  }
  await recordEvents(orgId, actor, events);
  return moved;
}

// ---- conversation + payloads ------------------------------------------------

export async function ticketExists(orgId: string, boardId: string, id: string): Promise<boolean> {
  return (await kv.exists(boardTicketKey(orgId, boardId, id))) === 1;
}

function byCreatedAt<T extends { createdAt: number; id: string }>(a: T, b: T): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

// Everything the side panel needs for one ticket, in a single read.
export async function getTicketDetail(
  orgId: string,
  board: Board,
  id: string
): Promise<{ messages: TicketMessage[]; payloads: TicketPayload[]; history: DomainEvent[] } | null> {
  if (!(await ticketExists(orgId, board.id, id))) return null;

  const [messages, payloads, history] = await Promise.all([
    board.features.conversation
      ? kv.hgetall<Record<string, TicketMessage>>(ticketMessagesKey(orgId, board.id, id))
      : null,
    board.features.payloads
      ? kv.hgetall<Record<string, TicketPayload>>(ticketPayloadsKey(orgId, board.id, id))
      : null,
    listTicketHistory(orgId, id),
  ]);

  return {
    messages: Object.values(messages ?? {}).sort(byCreatedAt),
    payloads: Object.values(payloads ?? {}).sort(byCreatedAt),
    history,
  };
}

type Author = { userId: string; email: string; via?: Actor["via"] };

function cleanMessageBody(raw: unknown): string | StoreError {
  const body = typeof raw === "string" ? raw.trim() : "";
  if (!body) return { error: "Message is required." };
  if (body.length > MAX_MESSAGE_LENGTH) {
    return { error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` };
  }
  return body;
}

export async function addMessage(
  orgId: string,
  board: Board,
  ticketId: string,
  input: { kind?: unknown; body?: unknown },
  author: Author
): Promise<{ message: TicketMessage; count: number } | null | StoreError> {
  if (!board.features.conversation) return { error: "Conversation isn't enabled on this board." };
  if (input.kind !== "request" && input.kind !== "response") return { error: "Invalid message type." };

  const body = cleanMessageBody(input.body);
  if (typeof body !== "string") return body;

  const ticket = await kv.get<Ticket>(boardTicketKey(orgId, board.id, ticketId));
  if (!ticket) return null;

  const key = ticketMessagesKey(orgId, board.id, ticketId);
  if ((await kv.hlen(key)) >= MAX_MESSAGES_PER_TICKET) {
    return { error: "This ticket has reached its message limit." };
  }

  const message: TicketMessage = {
    id: crypto.randomUUID(),
    ticketId,
    kind: input.kind,
    body,
    authorId: author.userId,
    authorEmail: author.email,
    createdAt: Date.now(),
  };
  await kv.hset(key, { [message.id]: message });
  const count = await kv.hincrby(ticketMetaKey(orgId, board.id), `${ticketId}:m`, 1);
  await recordEvent(orgId, author, { type: "ticket.message_added", ticket: ticketRef(ticket), kind: message.kind });
  return { message, count };
}

export async function editMessage(
  orgId: string,
  board: Board,
  ticketId: string,
  messageId: string,
  userId: string,
  input: { body?: unknown }
): Promise<TicketMessage | null | StoreError> {
  const body = cleanMessageBody(input.body);
  if (typeof body !== "string") return body;

  const key = ticketMessagesKey(orgId, board.id, ticketId);
  const existing = await kv.hget<TicketMessage>(key, messageId);
  if (!existing) return null;
  if (existing.authorId !== userId) {
    return { error: "You can only edit your own messages.", status: 403 };
  }

  const updated: TicketMessage = { ...existing, body, editedAt: Date.now() };
  await kv.hset(key, { [messageId]: updated });
  return updated;
}

export async function removeMessage(
  orgId: string,
  board: Board,
  ticketId: string,
  messageId: string,
  userId: string
): Promise<{ count: number } | null | StoreError> {
  const key = ticketMessagesKey(orgId, board.id, ticketId);
  const existing = await kv.hget<TicketMessage>(key, messageId);
  if (!existing) return null;
  if (existing.authorId !== userId) {
    return { error: "You can only delete your own messages.", status: 403 };
  }

  await kv.hdel(key, messageId);
  const count = await kv.hincrby(ticketMetaKey(orgId, board.id), `${ticketId}:m`, -1);
  return { count: Math.max(0, count) };
}

const METHOD_RE = /^[A-Za-z]{3,10}$/;

// Validates the client's request/response pair into the stored shape. Bodies are
// kept as-is (only outer whitespace trimmed) — nothing is parsed or rewritten.
function cleanPayload(input: {
  request?: unknown;
  response?: unknown;
}): Pick<TicketPayload, "request" | "response"> | StoreError {
  const req = (input.request ?? {}) as Record<string, unknown>;
  const res = (input.response ?? {}) as Record<string, unknown>;

  const reqBody = typeof req.body === "string" ? req.body.trim() : "";
  const resBody = typeof res.body === "string" ? res.body.trim() : "";
  if (!reqBody && !resBody) return { error: "Add a request or a response body." };
  if (reqBody.length > MAX_PAYLOAD_BODY || resBody.length > MAX_PAYLOAD_BODY) {
    return { error: `Each body can be at most ${MAX_PAYLOAD_BODY / 1000}KB.` };
  }

  const request: TicketPayload["request"] = { body: reqBody };
  const method = typeof req.method === "string" ? req.method.trim() : "";
  if (method) {
    if (!METHOD_RE.test(method)) return { error: "Method is invalid." };
    request.method = method.toUpperCase();
  }
  const url = typeof req.url === "string" ? req.url.trim() : "";
  if (url) {
    if (url.length > 2000) return { error: "URL is too long." };
    request.url = url;
  }

  const response: TicketPayload["response"] = { body: resBody };
  const rawStatus = res.status;
  if (rawStatus !== undefined && rawStatus !== null && rawStatus !== "") {
    const status = Number(rawStatus);
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      return { error: "Status must be an HTTP code between 100 and 599." };
    }
    response.status = status;
  }

  return { request, response };
}

export async function addPayload(
  orgId: string,
  board: Board,
  ticketId: string,
  input: { request?: unknown; response?: unknown },
  actor: Actor
): Promise<{ payload: TicketPayload; count: number } | null | StoreError> {
  if (!board.features.payloads) return { error: "Payloads aren't enabled on this board." };

  const cleaned = cleanPayload(input);
  if ("error" in cleaned) return cleaned;

  const ticket = await kv.get<Ticket>(boardTicketKey(orgId, board.id, ticketId));
  if (!ticket) return null;

  const key = ticketPayloadsKey(orgId, board.id, ticketId);
  if ((await kv.hlen(key)) >= MAX_PAYLOADS_PER_TICKET) {
    return { error: "This ticket has reached its payload limit." };
  }

  const payload: TicketPayload = {
    id: crypto.randomUUID(),
    ticketId,
    ...cleaned,
    createdBy: actor.userId,
    createdAt: Date.now(),
  };
  await kv.hset(key, { [payload.id]: payload });
  const count = await kv.hincrby(ticketMetaKey(orgId, board.id), `${ticketId}:p`, 1);
  await recordEvent(orgId, actor, { type: "ticket.payload_added", ticket: ticketRef(ticket) });
  return { payload, count };
}

// Any org member can edit a payload — it's shared reference data, unlike messages.
export async function editPayload(
  orgId: string,
  board: Board,
  ticketId: string,
  payloadId: string,
  input: { request?: unknown; response?: unknown }
): Promise<TicketPayload | null | StoreError> {
  const cleaned = cleanPayload(input);
  if ("error" in cleaned) return cleaned;

  const key = ticketPayloadsKey(orgId, board.id, ticketId);
  const existing = await kv.hget<TicketPayload>(key, payloadId);
  if (!existing) return null;

  const updated: TicketPayload = { ...existing, ...cleaned, updatedAt: Date.now() };
  await kv.hset(key, { [payloadId]: updated });
  return updated;
}

export async function removePayload(
  orgId: string,
  board: Board,
  ticketId: string,
  payloadId: string
): Promise<{ count: number } | null> {
  const key = ticketPayloadsKey(orgId, board.id, ticketId);
  if (!(await kv.hexists(key, payloadId))) return null;

  await kv.hdel(key, payloadId);
  const count = await kv.hincrby(ticketMetaKey(orgId, board.id), `${ticketId}:p`, -1);
  return { count: Math.max(0, count) };
}
