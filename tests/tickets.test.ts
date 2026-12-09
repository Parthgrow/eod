import { describe, expect, it } from "vitest";
import { LEGACY_BOARDS } from "@/lib/board-templates";
import { normalizeTicket, type Ticket } from "@/lib/tickets";

const board = (id: string) => LEGACY_BOARDS.find((b) => b.id === id)!;
const base = { id: "t1", title: "T", status: "todo", createdAt: 1, updatedAt: 1 };

describe("normalizeTicket", () => {
  it("moves the original boards' top-level values into fields", () => {
    const api = normalizeTicket({ ...base, boardId: "integrations", provider: "CRIF" } as unknown as Ticket, board("integrations"));
    expect(api.fields).toEqual({ provider: "CRIF" });
    expect("provider" in api).toBe(false);

    const gen = normalizeTicket({ ...base, boardId: "general", projectId: "p1" } as unknown as Ticket, board("general"));
    expect(gen.fields).toEqual({ projectId: "p1" });

    const los = normalizeTicket({ ...base, boardId: "los", tags: ["richpay"] } as unknown as Ticket, board("los"));
    expect(los.fields).toEqual({ tags: ["richpay"] });
    expect("tags" in los).toBe(false);
  });

  it("keeps built-in properties where they are", () => {
    const t = normalizeTicket(
      { ...base, boardId: "support", priority: "high", assigneeId: "u1", description: "d" } as Ticket,
      board("support")
    );
    expect(t).toMatchObject({ priority: "high", assigneeId: "u1", description: "d" });
    expect(t.fields).toBeUndefined();
  });

  it("returns tickets already in the new shape untouched", () => {
    const t: Ticket = { ...base, boardId: "integrations", fields: { provider: "CRIF" } };
    expect(normalizeTicket(t, board("integrations"))).toBe(t);
  });

  it("prefers a value already in fields over a stale top-level one", () => {
    const t = normalizeTicket(
      { ...base, boardId: "integrations", provider: "old", fields: { provider: "new" } } as unknown as Ticket,
      board("integrations")
    );
    expect(t.fields).toEqual({ provider: "new" });
    expect("provider" in t).toBe(false);
  });

  it("drops blank or malformed legacy values", () => {
    const t = normalizeTicket({ ...base, boardId: "los", tags: [] } as unknown as Ticket, board("los"));
    expect(t.fields).toBeUndefined();
    expect("tags" in t).toBe(false);
    const u = normalizeTicket({ ...base, boardId: "integrations", provider: 42 } as unknown as Ticket, board("integrations"));
    expect(u.fields).toBeUndefined();
  });
});
