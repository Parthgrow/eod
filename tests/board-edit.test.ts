import { describe, expect, it } from "vitest";
import { applyBoardOps, opAction, reorderIds, type BoardOp } from "@/lib/board-ops";
import { legacyBoardsFor } from "@/lib/board-templates";
import type { Board } from "@/lib/boards";

const boards = () => legacyBoardsFor("team", {});
const byId = (bs: Board[], id: string) => bs.find((b) => b.id === id)!;

function edit(id: string, ops: BoardOp[]) {
  const all = boards();
  return applyBoardOps(byId(all, id), ops, { others: all.filter((b) => b.id !== id), now: 5 });
}
function ok(r: ReturnType<typeof edit>) {
  if ("error" in r) throw new Error(r.error);
  return r;
}

describe("applyBoardOps", () => {
  it("renames without touching ids, and bumps the version", () => {
    const { board, effects } = ok(edit("support", [
      { op: "rename", title: "Help desk" },
      { op: "renameColumn", id: "waiting", label: "Waiting on customer" },
    ]));
    expect(board.title).toBe("Help desk");
    expect(board.columns.find((c) => c.id === "waiting")?.label).toBe("Waiting on customer");
    expect(board.version).toBe(2);
    expect(board.updatedAt).toBe(5);
    expect(effects).toEqual([]);
  });

  it("does not modify the board it was given", () => {
    const all = boards();
    const before = JSON.stringify(byId(all, "general"));
    applyBoardOps(byId(all, "general"), [{ op: "addColumn", label: "Review" }], { others: [], now: 1 });
    expect(JSON.stringify(byId(all, "general"))).toBe(before);
  });

  it("keeps the old prefix as an alias and refuses one another board uses", () => {
    const { board } = ok(edit("support", [{ op: "setPrefix", prefix: "help" }]));
    expect(board.prefix).toBe("HELP");
    expect(board.prefixAliases).toEqual(["SUP"]);
    const back = applyBoardOps(board, [{ op: "setPrefix", prefix: "SUP" }], { others: [], now: 6 });
    expect("error" in back ? back.error : back.board.prefixAliases).toEqual(["HELP"]);
    expect(edit("support", [{ op: "setPrefix", prefix: "GEN" }])).toMatchObject({ status: 409 });
  });

  it("refuses a slug another board uses, or a reserved one", () => {
    expect(edit("support", [{ op: "setSlug", slug: "los" }])).toMatchObject({ status: 409 });
    expect(edit("support", [{ op: "setSlug", slug: "order" }])).toMatchObject({ error: /URL name/ });
  });

  it("adds a column with a readable id, unique on the board", () => {
    const { board } = ok(edit("general", [{ op: "addColumn", label: "Review" }, { op: "addColumn", label: "review!" }]));
    expect(board.columns.map((c) => c.id)).toEqual(["todo", "in_progress", "done", "review", expect.stringMatching(/^c_/)]);
    expect(edit("general", [{ op: "addColumn", label: "in progress" }])).toMatchObject({ error: /two columns/ });
  });

  it("removing a column moves its tickets and repoints the start column", () => {
    const { board, effects } = ok(edit("general", [{ op: "removeColumn", id: "todo", moveTo: "in_progress" }]));
    expect(board.columns.map((c) => c.id)).toEqual(["in_progress", "done"]);
    expect(board.initialStatus).toBe("in_progress");
    expect(effects).toEqual([{ kind: "moveTickets", from: "todo", to: "in_progress" }]);
  });

  it("refuses to remove a column into itself or the last column", () => {
    expect(edit("general", [{ op: "removeColumn", id: "todo", moveTo: "todo" }])).toMatchObject({ error: /another column/ });
    const r = edit("general", [
      { op: "removeColumn", id: "todo", moveTo: "done" },
      { op: "removeColumn", id: "in_progress", moveTo: "done" },
      { op: "removeColumn", id: "done", moveTo: "done" },
    ]);
    expect("error" in r).toBe(true);
  });

  it("reorders columns only with the full list", () => {
    expect(ok(edit("general", [{ op: "reorderColumns", ids: ["done", "todo", "in_progress"] }])).board.columns[0].id).toBe("done");
    expect(edit("general", [{ op: "reorderColumns", ids: ["done", "todo"] }])).toMatchObject({ error: /every column/ });
  });

  it("adds, updates, archives and restores fields", () => {
    let { board } = ok(edit("general", [
      { op: "addField", field: { label: "Size", type: "select", options: ["S", "M", "L"] } },
      { op: "addField", field: { label: "Reviewer", type: "member", required: true } },
    ]));
    const size = board.fields.find((f) => f.label === "Size")!;
    expect(size.type === "select" && size.options.map((o) => o.label)).toEqual(["S", "M", "L"]);
    expect(board.fields.find((f) => f.label === "Reviewer")?.required).toBe(true);

    const r = applyBoardOps(board, [{ op: "archiveField", id: size.id }], { others: [], now: 9 });
    board = ok(r as ReturnType<typeof edit>).board;
    expect(board.fields.find((f) => f.id === size.id)?.archivedAt).toBeTruthy();
    board = ok(applyBoardOps(board, [{ op: "restoreField", id: size.id }], { others: [], now: 10 }) as ReturnType<typeof edit>).board;
    expect(board.fields.find((f) => f.id === size.id)?.archivedAt).toBeUndefined();
  });

  it("keeps option ids when renaming choices, so ticket values survive", () => {
    const { board } = ok(edit("general", [{ op: "addField", field: { label: "Size", type: "select", options: ["S", "M"] } }]));
    const size = board.fields.find((f) => f.label === "Size")!;
    if (size.type !== "select") throw new Error("select");
    const [s, m] = size.options;
    const next = ok(applyBoardOps(board, [{ op: "setOptions", id: size.id, options: [{ id: s.id, label: "Small" }, { id: m.id, label: "M" }, { label: "Large" }] }], { others: [], now: 2 }) as ReturnType<typeof edit>).board;
    const opts = (next.fields.find((f) => f.id === size.id) as typeof size).options;
    expect(opts.map((o) => [o.id === s.id, o.label])).toEqual([[true, "Small"], [false, "M"], [false, "Large"]]);
    expect(opts[1].id).toBe(m.id);
  });

  it("rejects invalid fields and unknown ops", () => {
    expect(edit("general", [{ op: "addField", field: { label: "Size", type: "select", options: [] } }])).toMatchObject({ error: /option/ });
    expect(edit("general", [{ op: "addField", field: { label: "Status", type: "text" } }])).toMatchObject({ error: /already a field/ });
    expect(edit("general", [{ op: "nope" } as unknown as BoardOp])).toMatchObject({ error: /Unknown operation/ });
    expect(edit("general", [])).toMatchObject({ error: /Nothing/ });
  });

  it("archives and restores a board, but never the last active one", () => {
    const { board } = ok(edit("los", [{ op: "archive" }]));
    expect(board.archivedAt).toBe(5);
    expect(ok(applyBoardOps(board, [{ op: "restore" }], { others: [], now: 6 }) as ReturnType<typeof edit>).board.archivedAt).toBeUndefined();
    const only = boards()[2];
    expect(applyBoardOps(only, [{ op: "archive" }], { others: [], now: 1 })).toMatchObject({ error: /only board/ });
  });

  it("maps archive ops to their own permission", () => {
    expect(opAction({ op: "archive" })).toBe("board.archive");
    expect(opAction({ op: "rename", title: "x" })).toBe("board.edit");
  });
});

describe("reorderIds", () => {
  it("needs every board exactly once", () => {
    expect(reorderIds(["a", "b", "c"], ["c", "a", "b"])).toEqual(["c", "a", "b"]);
    expect(reorderIds(["a", "b"], ["a", "a"])).toMatchObject({ error: /exactly once/ });
    expect(reorderIds(["a", "b"], ["a", "x"])).toMatchObject({ error: /exactly once/ });
  });
});
