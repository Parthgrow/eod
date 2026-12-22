// An event as a short sentence ("moved To do → In progress"), without the actor
// or time — callers add those. Pure; names are resolved through `Lookup`, so
// the panel, the MCP tools and the AI digest phrase events the same way.

import type { Board, FieldDef } from "@/lib/boards";
import type { FieldValue } from "@/lib/tickets";
import type { DomainEvent } from "@/lib/events/types";

export type Lookup = {
  board: (boardId: string) => Board | undefined;
  member: (userId: string) => string | undefined; // display name (email or its local part)
  project: (projectId: string) => string | undefined;
  tag: (fieldId: string, tagId: string) => string | undefined;
};

// The column's current name; if it no longer exists, its name when the event
// happened; failing both, the id.
function columnLabel(look: Lookup, boardId: string, columnId: string, atTheTime?: string): string {
  return look.board(boardId)?.columns.find((c) => c.id === columnId)?.label ?? atTheTime ?? columnId;
}

function valueText(look: Lookup, field: FieldDef | undefined, value: FieldValue | undefined): string {
  if (value === undefined || (Array.isArray(value) ? value.length === 0 : value === "")) return "nothing";
  if (Array.isArray(value)) {
    return value.map((id) => (field ? look.tag(field.id, id) : undefined) ?? id).join(", ");
  }
  switch (field?.type) {
    case "select":
      return field.options.find((o) => o.id === value)?.label ?? value;
    case "member":
      return look.member(value) ?? "someone";
    case "project":
      return look.project(value) ?? value;
    default:
      return value;
  }
}

export function describeEvent(e: DomainEvent, look: Lookup): string {
  switch (e.type) {
    case "ticket.created":
      return `created this ticket in ${columnLabel(look, e.ticket.boardId, e.status, e.statusLabel)}`;
    case "ticket.status_changed":
      return `moved ${columnLabel(look, e.ticket.boardId, e.from, e.fromLabel)} → ${columnLabel(look, e.ticket.boardId, e.to, e.toLabel)}${
        e.cause === "column_removed" ? " (column removed)" : ""
      }`;
    case "ticket.assigned":
      if (!e.to) return `unassigned ${e.from ? look.member(e.from) ?? "someone" : "it"}`;
      return `assigned it to ${look.member(e.to) ?? "someone"}`;
    case "ticket.priority_changed":
      return e.to ? `set priority to ${e.to.toUpperCase()}` : "cleared the priority";
    case "ticket.edited":
      if (e.changes.includes("title")) {
        return `renamed it from “${e.previousTitle ?? ""}”${e.changes.includes("description") ? " and edited the description" : ""}`;
      }
      return "edited the description";
    case "ticket.field_changed": {
      const field = look.board(e.ticket.boardId)?.fields.find((f) => f.id === e.fieldId);
      const name = field?.label ?? e.fieldId;
      const to = valueText(look, field, e.to);
      return to === "nothing" ? `cleared ${name}` : `set ${name} to ${to}`;
    }
    case "ticket.deleted":
      return `deleted “${e.ticket.title}”`;
    case "ticket.message_added":
      return e.kind === "request" ? "added a request to the conversation" : "replied in the conversation";
    case "ticket.payload_added":
      return "attached an API payload";
    case "eod.saved":
      return e.created ? `wrote their EOD for ${e.date}` : `updated their EOD for ${e.date}`;
    case "board.created":
      return `created the board “${e.board.title}”`;
    case "board.changed":
      return `changed the board “${e.board.title}” (${e.ops.join(", ")})`;
    case "workspace.created":
      return `created the workspace “${e.name}”`;
    case "workspace.renamed":
      return `renamed the workspace from “${e.from}” to “${e.to}”`;
    case "member.joined":
      if (e.how === "created") return "created this workspace";
      return `${e.userId === e.actor.userId ? "joined" : `added ${look.member(e.userId) ?? "someone"}`}${
        e.how === "invite" ? " through an invite link" : e.how === "domain" ? " (company email)" : ""
      }`;
    case "member.removed":
      return e.left ? "left the workspace" : `removed ${look.member(e.userId) ?? "someone"} from the workspace`;
    case "invite.created":
      return "created an invite link";
    case "invite.revoked":
      return "revoked an invite link";
    case "ai.settings_changed":
      if (e.enabled === true) return "turned AI features on";
      if (e.enabled === false) return "turned AI features off";
      return `changed AI settings (${e.changes.join(", ")})`;
  }
}
