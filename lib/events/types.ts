// Activity events: an append-only record of what happened in a workspace.
// Pure types — safe to import from the browser, the MCP server and tests.
//
// Events are an audit trail, not the source of truth: tickets, boards and EODs
// still live in their own keys. Events answer "what changed, when, by whom" —
// for the ticket history panel, and for AI features (daily digest, stale-work
// radar, auto-drafted EODs) that need to know what happened yesterday.
//
// Treat each shape as a contract: add new event types or optional fields
// freely; never change what an existing field means (bump `v` instead).

import type { FieldValue } from "@/lib/tickets";

// Who made a change, and through which door. AI-facing features care about
// the difference between a person in the app and an agent over MCP.
export type Via = "web" | "mcp" | "system";
export type Actor = { userId: string; via?: Via }; // via defaults to "web"

// Enough to show a ticket even after it's renamed, moved or deleted.
export type TicketRef = { id: string; boardId: string; title: string };
export type BoardRef = { id: string; title: string };

type Base = {
  id: string;
  v: 1;
  at: number; // epoch ms
  orgId: string;
  actor: { userId: string; via: Via };
};

export type DomainEvent = Base &
  (
    // *Label fields are the column names when the event happened, so history
    // stays readable after a column is renamed or removed.
    | { type: "ticket.created"; ticket: TicketRef; status: string; statusLabel?: string; priority?: string; assigneeId?: string }
    | {
        type: "ticket.status_changed";
        ticket: TicketRef;
        from: string;
        to: string;
        fromLabel?: string;
        toLabel?: string;
        cause?: "column_removed";
      }
    | { type: "ticket.assigned"; ticket: TicketRef; from?: string; to?: string }
    | { type: "ticket.priority_changed"; ticket: TicketRef; from?: string; to?: string }
    | { type: "ticket.edited"; ticket: TicketRef; changes: ("title" | "description")[]; previousTitle?: string }
    | { type: "ticket.field_changed"; ticket: TicketRef; fieldId: string; from?: FieldValue; to?: FieldValue }
    | { type: "ticket.deleted"; ticket: TicketRef }
    | { type: "ticket.message_added"; ticket: TicketRef; kind: "request" | "response" }
    | { type: "ticket.payload_added"; ticket: TicketRef }
    | { type: "eod.saved"; date: string; created: boolean }
    | { type: "board.created"; board: BoardRef }
    | { type: "board.changed"; board: BoardRef; ops: string[] }
    | { type: "ai.settings_changed"; changes: string[]; enabled?: boolean }
    | { type: "workspace.created"; name: string }
    | { type: "workspace.renamed"; from: string; to: string }
    // how: "invite" (link), "domain" (company email auto-join), "created" (the creator)
    | { type: "member.joined"; userId: string; how: "invite" | "domain" | "created"; inviteId?: string }
    | { type: "member.removed"; userId: string; left: boolean }
    | { type: "invite.created"; inviteId: string; expiresAt: number }
    | { type: "invite.revoked"; inviteId: string }
  );

export type EventType = DomainEvent["type"];

// What a store hands to the log; the log stamps id, v, at, orgId and actor.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewEvent = DistributiveOmit<DomainEvent, keyof Base>;

export type TicketEvent = Extract<DomainEvent, { ticket: TicketRef }>;

export function isTicketEvent(e: DomainEvent): e is TicketEvent {
  return "ticket" in e;
}
