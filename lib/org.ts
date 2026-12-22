// Shared org types + domain helpers. No `server-only` here so these are safe to
// use from anywhere; KV access lives in lib/org-store.ts.

export type OrgKind = "team" | "personal";

// A member's role in their org. The first member of an org is its "admin".
// Today both roles can do everything; what each role may do is decided in one
// place, lib/permissions.ts, so tightening it later is a one-line change.
export type MemberRole = "member" | "admin";

export const MEMBER_ROLES: readonly MemberRole[] = ["member", "admin"];

export function isMemberRole(value: unknown): value is MemberRole {
  return typeof value === "string" && (MEMBER_ROLES as readonly string[]).includes(value);
}

export type Organization = {
  id: string; // personal: `personal:{userId}`; company: the email domain; created: `ws_…`
  kind: OrgKind;
  domain: string; // email domain (informational; "" for created workspaces)
  name: string;
  autoJoinDomain?: string; // sign-ins with this email domain join automatically (company workspaces)
  createdAt: number;
  createdBy: string; // userId of the first member
};

export type Membership = {
  userId: string;
  orgId: string;
  role: MemberRole;
  joinedAt: number;
};

// Common public/free email providers. Users on these never auto-share a
// workspace — each gets a personal (solo) org instead.
export const PUBLIC_EMAIL_DOMAINS = new Set<string>([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.in",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "mail.com",
  "zoho.com",
  "yandex.com",
]);

export function domainOf(email: string): string {
  return email.trim().toLowerCase().split("@")[1] ?? "";
}

export function isPublicDomain(domain: string): boolean {
  return PUBLIC_EMAIL_DOMAINS.has(domain.toLowerCase());
}

// ---- workspaces ------------------------------------------------------------------
// A user belongs to several workspaces ("orgs" in the code and KV keys):
//   - their personal one, `personal:{userId}` — always exists, only them in it;
//   - a company one, id = their email domain, joined automatically (unless the
//     domain is a public provider);
//   - any team workspace they created ("ws_…") or joined through an invite.
// The session carries the one they are working in; switching re-issues it.

export function personalOrgId(userId: string): string {
  return `personal:${userId}`;
}

export function isPersonalOrg(org: Pick<Organization, "kind">): boolean {
  return org.kind === "personal";
}

// The email domain whose sign-ins join this workspace automatically, if any.
// Company workspaces created before this field existed have id === domain.
export function autoJoinDomainOf(org: Organization): string | undefined {
  if (org.autoJoinDomain) return org.autoJoinDomain;
  if (org.kind === "team" && org.domain && org.id === org.domain) return org.domain;
  return undefined;
}

// What the switcher calls a workspace.
export function workspaceLabel(org: Pick<Organization, "kind" | "name">): string {
  return org.kind === "personal" ? "Personal" : org.name;
}

export const MAX_WORKSPACE_NAME = 40;
export const MAX_WORKSPACES_PER_USER = 20;

export function validateWorkspaceName(raw: unknown): string | { error: string } {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name) return { error: "Give the workspace a name." };
  if (name.length > MAX_WORKSPACE_NAME) return { error: `Names can be at most ${MAX_WORKSPACE_NAME} characters.` };
  return name;
}

// Where to send someone after signing in: only a path inside this app, never
// another site ("//evil.com", "https://…", "/\\evil.com").
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if (raw.length > 300 || /[\u0000-\u001f]/.test(raw)) return "/";
  return raw;
}

// Picks one of a user's workspaces from what someone typed (an MCP tool's
// `workspace` argument): an exact id, or a name ignoring case and spaces at
// the ends ("Personal" names the personal workspace). Membership is implied:
// only the user's own workspaces are searched.
export function matchWorkspace<W extends { id: string; name: string }>(
  workspaces: W[],
  input: string
): { workspace: W } | { error: string } {
  const raw = input.trim();
  const byId = workspaces.find((w) => w.id === raw);
  if (byId) return { workspace: byId };
  const named = workspaces.filter((w) => w.name.trim().toLowerCase() === raw.toLowerCase());
  if (named.length === 1) return { workspace: named[0] };
  const list = workspaces.map((w) => `"${w.name}" (${w.id})`).join(", ");
  if (named.length > 1) return { error: `More than one workspace is called "${raw}". Pass its id instead: ${list}.` };
  return { error: `You're not in a workspace called "${raw}". Your workspaces: ${list}.` };
}
