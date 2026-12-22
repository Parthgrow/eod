// Invite link rules — pure, shared by the store, the API and tests.

export const INVITE_DEFAULT_DAYS = 7;

// What a workspace lists about each link (the raw token is never stored).
export type InviteInfo = {
  id: string;
  hash: string; // sha256 of the token
  hint: string; // first 8 chars, e.g. "inv_AbCd"
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  maxUses?: number; // unlimited when absent
  revokedAt?: number;
};

export type InviteStatus = "active" | "expired" | "used_up" | "revoked";

export function inviteStatus(info: Pick<InviteInfo, "expiresAt" | "maxUses" | "revokedAt">, uses: number, now: number): InviteStatus {
  if (info.revokedAt) return "revoked";
  if (now >= info.expiresAt) return "expired";
  if (info.maxUses !== undefined && uses >= info.maxUses) return "used_up";
  return "active";
}
