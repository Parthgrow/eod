import { describe, expect, it } from "vitest";
import {
  autoJoinDomainOf,
  matchWorkspace,
  personalOrgId,
  safeNextPath,
  validateWorkspaceName,
  workspaceLabel,
  type Organization,
} from "@/lib/org";
import { inviteStatus } from "@/lib/invite-rules";
import { roleCan } from "@/lib/permissions";

const org = (o: Partial<Organization>): Organization => ({
  id: "x",
  kind: "team",
  domain: "",
  name: "X",
  createdAt: 0,
  createdBy: "u1",
  ...o,
});

describe("workspace helpers", () => {
  it("builds the personal workspace id", () => {
    expect(personalOrgId("u1")).toBe("personal:u1");
  });

  it("labels the personal workspace 'Personal' whatever its stored name", () => {
    expect(workspaceLabel(org({ kind: "personal", name: "ana@gmail.com" }))).toBe("Personal");
    expect(workspaceLabel(org({ name: "Radhe Labs" }))).toBe("Radhe Labs");
  });

  it("knows which workspaces auto-join by email domain", () => {
    expect(autoJoinDomainOf(org({ id: "finaxle.com", domain: "finaxle.com" }))).toBe("finaxle.com"); // company, pre-field
    expect(autoJoinDomainOf(org({ id: "acme.com", domain: "acme.com", autoJoinDomain: "acme.com" }))).toBe("acme.com");
    expect(autoJoinDomainOf(org({ id: "ws_abc", domain: "" }))).toBeUndefined(); // created workspace
    expect(autoJoinDomainOf(org({ id: "personal:u1", kind: "personal", domain: "gmail.com" }))).toBeUndefined();
  });

  it("validates workspace names", () => {
    expect(validateWorkspaceName("  Radhe   Labs ")).toBe("Radhe Labs");
    expect(validateWorkspaceName("")).toMatchObject({ error: expect.any(String) });
    expect(validateWorkspaceName(42)).toMatchObject({ error: expect.any(String) });
    expect(validateWorkspaceName("x".repeat(41))).toMatchObject({ error: /40/ });
  });
});

describe("safeNextPath", () => {
  it("keeps paths inside the app", () => {
    expect(safeNextPath("/join/inv_abc")).toBe("/join/inv_abc");
    expect(safeNextPath("/board/api?ticket=API-3")).toBe("/board/api?ticket=API-3");
  });

  it("refuses anything that could leave the site", () => {
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "evil.com", "", null, undefined, 5, "/a\nb"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});

describe("inviteStatus", () => {
  const base = { expiresAt: 1000 };
  it("is active until it expires, is used up, or is revoked", () => {
    expect(inviteStatus(base, 0, 500)).toBe("active");
    expect(inviteStatus(base, 0, 1000)).toBe("expired");
    expect(inviteStatus({ ...base, maxUses: 2 }, 1, 500)).toBe("active");
    expect(inviteStatus({ ...base, maxUses: 2 }, 2, 500)).toBe("used_up");
    expect(inviteStatus({ ...base, revokedAt: 400 }, 0, 500)).toBe("revoked");
    expect(inviteStatus({ ...base, maxUses: 1, revokedAt: 1 }, 5, 5000)).toBe("revoked"); // revoked wins
  });
});

describe("workspace permissions", () => {
  it("lets members invite but only admins manage", () => {
    expect(roleCan("member", "workspace.invite")).toBe(true);
    expect(roleCan("member", "workspace.manage")).toBe(false);
    expect(roleCan("admin", "workspace.manage")).toBe(true);
    expect(roleCan(null, "workspace.invite")).toBe(false);
  });
});

describe("matchWorkspace (MCP `workspace` argument)", () => {
  const mine = [
    { id: "personal:u1", name: "Personal" },
    { id: "ws_abc", name: "Radhe Labs" },
    { id: "acme.com", name: "acme.com" },
  ];
  it("matches an id or a name, ignoring case and outer spaces", () => {
    expect(matchWorkspace(mine, "ws_abc")).toEqual({ workspace: mine[1] });
    expect(matchWorkspace(mine, "  radhe LABS ")).toEqual({ workspace: mine[1] });
    expect(matchWorkspace(mine, "personal")).toEqual({ workspace: mine[0] });
  });
  it("refuses workspaces the user isn't in, listing theirs", () => {
    const r = matchWorkspace(mine, "ws_someone_else");
    expect("error" in r && r.error).toMatch(/not in a workspace.*Radhe Labs/);
  });
  it("asks for an id when two workspaces share a name", () => {
    const r = matchWorkspace([...mine, { id: "ws_def", name: "radhe labs" }], "Radhe Labs");
    expect("error" in r && r.error).toMatch(/More than one/);
  });
});
