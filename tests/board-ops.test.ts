import { describe, expect, it } from "vitest";
import { planNewBoard, prefixTaken } from "@/lib/board-ops";
import { legacyBoardsFor } from "@/lib/board-templates";
import { MAX_BOARDS, type Board } from "@/lib/boards";
import { boardPermissions, roleCan } from "@/lib/permissions";

const ctx = { id: "b_new", now: 1000, actorId: "u1" };
const team = () => legacyBoardsFor("team", {});
const isBoard = (r: Board | { error: string }): r is Board => !("error" in r);

describe("planNewBoard", () => {
  it("builds a valid board from a template, deriving slug and prefix", () => {
    const r = planNewBoard(team(), { title: "Hiring", template: "pipeline" }, ctx);
    expect(isBoard(r)).toBe(true);
    if (!isBoard(r)) return;
    expect(r).toMatchObject({ id: "b_new", slug: "hiring", prefix: "HIR", title: "Hiring", version: 1, createdBy: "u1" });
    expect(r.columns.map((c) => c.id)).toEqual(["backlog", "in_progress", "testing", "live"]);
    expect(r.fields.map((f) => f.type)).toEqual(["text", "member"]);
  });

  it("defaults to the kanban template", () => {
    const r = planNewBoard(team(), { title: "Bugs" }, ctx);
    expect(isBoard(r) && r.columns.map((c) => c.label)).toEqual(["To do", "In progress", "Done"]);
  });

  it("makes derived slug and prefix unique", () => {
    const first = planNewBoard(team(), { title: "Support" }, ctx);
    expect(isBoard(first) && [first.slug, first.prefix]).toEqual(["support-2", "SUPA"]);
  });

  it("rejects a given slug or prefix that is taken, including an earlier prefix", () => {
    expect(planNewBoard(team(), { title: "X", slug: "los" }, ctx)).toMatchObject({ status: 409 });
    expect(planNewBoard(team(), { title: "X", prefix: "gen" }, ctx)).toMatchObject({ status: 409 });
    const boards = team();
    boards[1] = { ...boards[1], prefix: "HELP", prefixAliases: ["SUP"] };
    expect(prefixTaken(boards, "SUP")).toBe(true);
    expect(planNewBoard(boards, { title: "X", prefix: "SUP" }, ctx)).toMatchObject({ status: 409 });
  });

  it("rejects bad input", () => {
    expect(planNewBoard(team(), { title: "  " }, ctx)).toEqual({ error: "Board title is required." });
    expect(planNewBoard(team(), { title: "X", template: "nope" }, ctx)).toMatchObject({ error: /Unknown template/ });
    expect(planNewBoard(team(), { title: "X", slug: "Has Spaces" }, ctx)).toMatchObject({ error: /URL name/ });
    expect(planNewBoard(team(), { title: "X", prefix: "A1" }, ctx)).toMatchObject({ error: /prefix/ });
  });

  it("caps the number of boards", () => {
    const many = Array.from({ length: MAX_BOARDS }, (_, i) => ({ ...team()[2], id: `b${i}`, slug: `s${i}`, prefix: `P${"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i % 26]}${"ABCDEFGHIJ"[Math.floor(i / 26)]}` }));
    expect(planNewBoard(many, { title: "One more" }, ctx)).toMatchObject({ error: /at most/ });
  });

  it("never shares template objects between boards", () => {
    const a = planNewBoard(team(), { title: "A" }, ctx);
    const b = planNewBoard(team(), { title: "B" }, ctx);
    if (!isBoard(a) || !isBoard(b)) throw new Error("expected boards");
    a.columns[0].label = "changed";
    expect(b.columns[0].label).toBe("To do");
  });
});

describe("permissions", () => {
  it("lets members and admins manage boards today", () => {
    for (const role of ["member", "admin"] as const) {
      expect(boardPermissions(role)).toEqual({ canCreate: true, canEdit: true, canArchive: true, canReorder: true });
    }
  });

  it("denies non-members", () => {
    expect(roleCan(null, "board.create")).toBe(false);
  });
});
