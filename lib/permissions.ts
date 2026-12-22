// Who may do what. Pure (no KV), so pages, routes, MCP tools and tests share it.
//
// Today every member may manage boards. Roles already exist (the first member
// of an org is its admin), so restricting an action later is a change to this
// table only — e.g. "board.edit": ["admin"].

import type { MemberRole } from "@/lib/org";

export type Action =
  | "board.create"
  | "board.edit"
  | "board.archive"
  | "board.reorder"
  | "ai.manage"
  | "workspace.invite"
  | "workspace.manage";

const POLICY: Record<Action, readonly MemberRole[]> = {
  "board.create": ["member", "admin"],
  "board.edit": ["member", "admin"],
  "board.archive": ["member", "admin"],
  "board.reorder": ["member", "admin"],
  // Turning AI on sends workspace data to the model provider; a likely first
  // candidate for admin-only.
  "ai.manage": ["member", "admin"],
  // Anyone in a team workspace can create an invite link (small teams).
  "workspace.invite": ["member", "admin"],
  // Rename, remove members, change roles, revoke others' links: admins only.
  "workspace.manage": ["admin"],
};

export function roleCan(role: MemberRole | null, action: Action): boolean {
  return role !== null && POLICY[action].includes(role);
}

// What the UI needs to know to show or hide board-management controls.
export function boardPermissions(role: MemberRole | null) {
  return {
    canCreate: roleCan(role, "board.create"),
    canEdit: roleCan(role, "board.edit"),
    canArchive: roleCan(role, "board.archive"),
    canReorder: roleCan(role, "board.reorder"),
  };
}

export type BoardPermissions = ReturnType<typeof boardPermissions>;
