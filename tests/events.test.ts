import { describe, expect, it } from "vitest";
import { LEGACY_BOARDS } from "@/lib/board-templates";
import { ticketUpdateEvents } from "@/lib/events/diff";
import { describeEvent, type Lookup } from "@/lib/events/describe";
import type { DomainEvent, NewEvent } from "@/lib/events/types";
import type { Ticket } from "@/lib/tickets";

const los = LEGACY_BOARDS.find((b) => b.id === "los")!;
const general = LEGACY_BOARDS.find((b) => b.id === "general")!;
const base: Ticket = { id: "t1", boardId: "los", title: "Fix login", status: "todo", createdAt: 1, updatedAt: 1 };

const look: Lookup = {
  board: (id) => LEGACY_BOARDS.find((b) => b.id === id),
  member: (id) => ({ u1: "ana", u2: "bo" })[id],
  project: (id) => ({ p1: "Alpha" })[id],
  tag: (_f, id) => ({ richpay: "Richpay", richman: "Richman" })[id],
};
const stamp = (e: NewEvent): DomainEvent =>
  ({ ...e, id: "e", v: 1, at: 0, orgId: "o", actor: { userId: "u1", via: "web" } }) as DomainEvent;

describe("ticketUpdateEvents", () => {
  it("reports nothing when nothing changed", () => {
    expect(ticketUpdateEvents(base, { ...base, updatedAt: 9 }, los)).toEqual([]);
  });

  it("reports each kind of change, with the new title on the ticket ref", () => {
    const after: Ticket = {
      ...base,
      title: "Fix login on Safari",
      description: "steps…",
      status: "testing",
      priority: "p1",
      assigneeId: "u2",
      fields: { tags: ["richpay"] },
    };
    const events = ticketUpdateEvents(base, after, los);
    expect(events.map((e) => e.type)).toEqual([
      "ticket.status_changed",
      "ticket.assigned",
      "ticket.priority_changed",
      "ticket.edited",
      "ticket.field_changed",
    ]);
    expect(events[0]).toMatchObject({
      from: "todo",
      to: "testing",
      fromLabel: "To do",
      toLabel: "Testing",
      ticket: { id: "t1", title: "Fix login on Safari" },
    });
    expect(events[3]).toMatchObject({ changes: ["title", "description"], previousTitle: "Fix login" });
    expect(events[4]).toMatchObject({ fieldId: "tags", from: undefined, to: ["richpay"] });
  });

  it("treats a blank and a missing value as the same", () => {
    const before = { ...base, description: "", fields: { tags: [] } } as Ticket;
    expect(ticketUpdateEvents(before, { ...base }, los)).toEqual([]);
  });

  it("notices a tags field being cleared", () => {
    const before = { ...base, fields: { tags: ["richpay", "richman"] } };
    const after = { ...base, fields: {} };
    expect(ticketUpdateEvents(before, after, los)).toMatchObject([{ type: "ticket.field_changed", fieldId: "tags", to: undefined }]);
  });
});

describe("describeEvent", () => {
  const ref = { id: "t1", boardId: "los", title: "Fix login" };
  it("uses column labels, names and option values", () => {
    expect(describeEvent(stamp({ type: "ticket.status_changed", ticket: ref, from: "todo", to: "testing" }), look)).toBe(
      "moved To do → Testing"
    );
    expect(describeEvent(stamp({ type: "ticket.assigned", ticket: ref, from: "u1", to: "u2" }), look)).toBe("assigned it to bo");
    expect(describeEvent(stamp({ type: "ticket.assigned", ticket: ref, from: "u2" }), look)).toBe("unassigned bo");
    expect(describeEvent(stamp({ type: "ticket.field_changed", ticket: ref, fieldId: "tags", to: ["richpay", "richman"] }), look)).toBe(
      "set LOS to Richpay, Richman"
    );
    expect(
      describeEvent(stamp({ type: "ticket.field_changed", ticket: { ...ref, boardId: general.id }, fieldId: "projectId", to: "p1" }), look)
    ).toBe("set Project to Alpha");
    expect(describeEvent(stamp({ type: "ticket.priority_changed", ticket: ref, to: "p2" }), look)).toBe("set priority to P2");
  });

  it("uses the column name from when it happened once the column is gone", () => {
    const e = stamp({ type: "ticket.status_changed", ticket: ref, from: "review", to: "done", fromLabel: "Review", toLabel: "Done" });
    expect(describeEvent(e, look)).toBe("moved Review → Done");
  });

  it("falls back to ids for things it can't resolve", () => {
    expect(describeEvent(stamp({ type: "ticket.status_changed", ticket: { ...ref, boardId: "gone" }, from: "a", to: "b" }), look)).toBe(
      "moved a → b"
    );
  });

  it("marks moves caused by a removed column", () => {
    expect(
      describeEvent(stamp({ type: "ticket.status_changed", ticket: ref, from: "todo", to: "done", cause: "column_removed" }), look)
    ).toContain("(column removed)");
  });
});
