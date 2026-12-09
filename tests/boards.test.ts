import { describe, expect, it } from "vitest";
import { matchesPrefix, slugify, suggestPrefix, validateBoard, type Board } from "@/lib/boards";
import { cloneBoard, LEGACY_BOARDS, legacyBoardsFor } from "@/lib/board-templates";

const general = () => cloneBoard(LEGACY_BOARDS.find((b) => b.id === "general")!);

describe("validateBoard", () => {
  it("accepts every original board unchanged", () => {
    for (const b of LEGACY_BOARDS) expect(validateBoard(b), b.id).toBeNull();
  });

  it("rejects a board without columns", () => {
    const b = general();
    b.columns = [];
    expect(validateBoard(b)).toMatch(/at least one column/);
  });

  it("requires the initial status to be a column", () => {
    const b = general();
    b.initialStatus = "nope";
    expect(validateBoard(b)).toMatch(/start in one of/);
  });

  it("rejects duplicate column names, case-insensitively", () => {
    const b = general();
    b.columns.push({ id: "c_x", label: "to DO" });
    expect(validateBoard(b)).toMatch(/two columns/);
  });

  it("rejects field ids that collide with built-in ticket properties", () => {
    const b = general();
    b.fields.push({ id: "status", label: "Stage", type: "text" });
    expect(validateBoard(b)).toMatch(/reserved/);
  });

  it("rejects a field labelled like a built-in field", () => {
    const b = general();
    b.fields.push({ id: "f_x", label: "Priority", type: "text" });
    expect(validateBoard(b)).toMatch(/already a field/);
  });

  it("lets an archived field share a label with an active one", () => {
    const b = general();
    b.fields.push({ id: "f_old", label: "Project", type: "text", archivedAt: 1 });
    expect(validateBoard(b)).toBeNull();
  });

  it("needs options on a select field, with unique names", () => {
    const b = general();
    b.fields.push({ id: "f_s", label: "Size", type: "select", options: [] });
    expect(validateBoard(b)).toMatch(/at least one option/);
    b.fields[1] = { id: "f_s", label: "Size", type: "select", options: [{ id: "a", label: "S" }, { id: "b", label: "s" }] };
    expect(validateBoard(b)).toMatch(/duplicate option/);
  });

  it("checks slug and prefix format", () => {
    expect(validateBoard({ ...general(), slug: "Bad Slug" } as Board)).toMatch(/URL name/);
    expect(validateBoard({ ...general(), prefix: "g1" } as Board)).toMatch(/prefix/);
  });
});

describe("naming helpers", () => {
  it("slugifies titles", () => {
    expect(slugify("Sales & Leads")).toBe("sales-leads");
    expect(slugify("  --LOS & CRM--  ")).toBe("los-crm");
  });

  it("suggests a prefix from the title", () => {
    expect(suggestPrefix("Customer Onboarding")).toBe("CO");
    expect(suggestPrefix("Hiring")).toBe("HIR");
    expect(suggestPrefix("!!")).toBe("TK");
  });

  it("matches current and earlier prefixes, case-insensitively", () => {
    const b = { ...general(), prefix: "HELP", prefixAliases: ["SUP"] };
    expect(matchesPrefix(b, "help")).toBe(true);
    expect(matchesPrefix(b, "sup")).toBe(true);
    expect(matchesPrefix(b, "GEN")).toBe(false);
  });
});

describe("legacyBoardsFor", () => {
  it("gives a team workspace all four original boards, in order", () => {
    expect(legacyBoardsFor("team", {}).map((b) => b.id)).toEqual(["integrations", "support", "general", "los"]);
  });

  it("treats a workspace with no org record like a team (the old behaviour)", () => {
    expect(legacyBoardsFor(undefined, {})).toHaveLength(4);
  });

  it("gives a personal workspace General plus boards it already has tickets on", () => {
    expect(legacyBoardsFor("personal", {}).map((b) => b.id)).toEqual(["general"]);
    expect(legacyBoardsFor("personal", { support: 2, los: 0 }).map((b) => b.id)).toEqual(["support", "general"]);
  });

  it("returns copies, never the shared catalog objects", () => {
    const [b] = legacyBoardsFor("team", {});
    b.columns.push({ id: "x", label: "X" });
    expect(LEGACY_BOARDS[0].columns.some((c) => c.id === "x")).toBe(false);
  });
});
