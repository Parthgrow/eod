// What changed between two versions of a ticket, as events. Pure: the store
// calls it with the ticket before and after a write.

import type { Board } from "@/lib/boards";
import type { FieldValue, Ticket } from "@/lib/tickets";
import type { NewEvent, TicketRef } from "@/lib/events/types";

export function ticketRef(t: Pick<Ticket, "id" | "boardId" | "title">): TicketRef {
  return { id: t.id, boardId: t.boardId, title: t.title };
}

function sameValue(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : [];
    const y = Array.isArray(b) ? b : [];
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  return (a ?? "") === (b ?? "");
}

export function columnLabel(board: Pick<Board, "columns">, columnId: string): string | undefined {
  return board.columns.find((c) => c.id === columnId)?.label;
}

export function ticketUpdateEvents(before: Ticket, after: Ticket, board: Pick<Board, "fields" | "columns">): NewEvent[] {
  const ticket = ticketRef(after);
  const events: NewEvent[] = [];

  if (before.status !== after.status) {
    events.push({
      type: "ticket.status_changed",
      ticket,
      from: before.status,
      to: after.status,
      fromLabel: columnLabel(board, before.status),
      toLabel: columnLabel(board, after.status),
    });
  }
  if ((before.assigneeId ?? "") !== (after.assigneeId ?? "")) {
    events.push({ type: "ticket.assigned", ticket, from: before.assigneeId, to: after.assigneeId });
  }
  if ((before.priority ?? "") !== (after.priority ?? "")) {
    events.push({ type: "ticket.priority_changed", ticket, from: before.priority, to: after.priority });
  }

  const changes: ("title" | "description")[] = [];
  if (before.title !== after.title) changes.push("title");
  if ((before.description ?? "") !== (after.description ?? "")) changes.push("description");
  if (changes.length) {
    events.push({
      type: "ticket.edited",
      ticket,
      changes,
      ...(changes.includes("title") ? { previousTitle: before.title } : {}),
    });
  }

  // Board fields, in the board's order (unknown ids last, so nothing is missed).
  const ids = new Set([...Object.keys(before.fields ?? {}), ...Object.keys(after.fields ?? {})]);
  const ordered = [...board.fields.map((f) => f.id).filter((id) => ids.has(id)), ...[...ids].filter((id) => !board.fields.some((f) => f.id === id))];
  for (const fieldId of ordered) {
    const from = before.fields?.[fieldId];
    const to = after.fields?.[fieldId];
    if (!sameValue(from, to)) events.push({ type: "ticket.field_changed", ticket, fieldId, from, to });
  }

  return events;
}
