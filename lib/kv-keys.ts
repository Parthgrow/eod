export function userKey(userId: string): string {
  return `eod:user:${userId}`;
}

export function userByEmailKey(email: string): string {
  return `eod:user:by-email:${email.trim().toLowerCase()}`;
}

export function accountKey(providerId: string, userId: string): string {
  return `eod:account:${providerId}:${userId}`;
}

export function entryKey(userId: string, date: string): string {
  return `eod:user:${userId}:entry:${date}`;
}

export function entryIndexKey(userId: string): string {
  return `eod:user:${userId}:entry_dates`;
}

// Organizations & membership (workspaces).
export function orgKey(orgId: string): string {
  return `org:${orgId}`;
}

export function orgMembersKey(orgId: string): string {
  return `org:${orgId}:members`; // Set<userId> — org → users index
}

export function orgMemberKey(orgId: string, userId: string): string {
  return `org:${orgId}:member:${userId}`; // Hash — the membership "row"
}

export function userOrgsKey(userId: string): string {
  return `eod:user:${userId}:orgs`; // Set<orgId> — user → orgs index (many-to-many seam)
}

// Board definitions — each org's boards, stored once the org has its own (until
// then the org reads the original four from lib/board-templates.ts).
export function orgBoardsKey(orgId: string): string {
  return `org:${orgId}:boards`; // zset — boardId, scored by tab position
}

export function boardDefKey(orgId: string, boardId: string): string {
  return `org:${orgId}:board:${boardId}:def`; // json — Board (lib/boards.ts)
}

export function boardsLockKey(orgId: string): string {
  return `org:${orgId}:boards_lock`; // string, short TTL — held while a board change is saved
}

// Boards & tickets — a board's tickets are scoped to an organization.
export function boardTicketsIndexKey(orgId: string, boardId: string): string {
  return `org:${orgId}:board:${boardId}:tickets`;
}

export function boardTicketKey(orgId: string, boardId: string, ticketId: string): string {
  return `org:${orgId}:board:${boardId}:ticket:${ticketId}`;
}

// Per-board ticket numbering + counters. Kept in their own keys (not in the ticket
// JSON) so numbering never rewrites existing tickets and counts update atomically.
export function ticketSeqKey(orgId: string, boardId: string): string {
  return `org:${orgId}:board:${boardId}:seq`; // string (int) — last issued number
}

export function ticketMetaKey(orgId: string, boardId: string): string {
  // Hash — `{ticketId}:n` number, `{ticketId}:m` message count, `{ticketId}:p` payload count
  return `org:${orgId}:board:${boardId}:ticket_meta`;
}

export function ticketNumbersKey(orgId: string, boardId: string): string {
  return `org:${orgId}:board:${boardId}:ticket_numbers`; // Hash — number → ticketId
}

export function ticketMessagesKey(orgId: string, boardId: string, ticketId: string): string {
  return `org:${orgId}:board:${boardId}:ticket:${ticketId}:messages`; // Hash — messageId → json
}

export function ticketPayloadsKey(orgId: string, boardId: string, ticketId: string): string {
  return `org:${orgId}:board:${boardId}:ticket:${ticketId}:payloads`; // Hash — payloadId → json
}

// The tag list behind one tags field. The LOS board's original field ("tags")
// keeps the key it has always used, so its list never needs moving.
export function fieldTagsKey(orgId: string, boardId: string, fieldId: string): string {
  return fieldId === "tags"
    ? `org:${orgId}:board:${boardId}:tags` // Hash — tagId → { id, name, createdAt, createdBy? }
    : `org:${orgId}:board:${boardId}:field:${fieldId}:tags`; // same shape
}

// Projects — a normalized entity referenced by tickets, scoped to an organization.
export function projectsIndexKey(orgId: string): string {
  return `org:${orgId}:projects`;
}

export function projectKey(orgId: string, projectId: string): string {
  return `org:${orgId}:project:${projectId}`;
}

// Org-wide EOD feed — sorted set of `${date}#${userId}` refs, scored by date.
export function orgEntryIndexKey(orgId: string): string {
  return `org:${orgId}:eod_index`;
}

// MCP access tokens. Only the SHA-256 of a token is stored; the raw token is
// shown to the user once and never persisted.
export function mcpTokenKey(sha256: string): string {
  return `eod:mcp:token:${sha256}`; // json — { userId, tokenId }
}

export function userMcpTokensKey(userId: string): string {
  return `eod:user:${userId}:mcp_tokens`; // Hash — tokenId → { id, name, hint, hash, createdAt }
}

// End-of-week summaries — agent-generated rollups of a user's EODs.
export function eowEntryKey(userId: string, weekKey: string): string {
  return `eod:user:${userId}:eow:${weekKey}`;
}

export function eowIndexKey(userId: string): string {
  return `eod:user:${userId}:eow_weeks`;
}

// Org-wide EOW feed — sorted set of `${weekKey}#${userId}` refs, scored by week.
export function orgEowIndexKey(orgId: string): string {
  return `org:${orgId}:eow_index`;
}

// Activity events (lib/events). One sorted set per org per UTC day, scored by
// time, so "everything since yesterday 9:00 IST" is a range read over 1–2 keys.
export function orgEventsDayKey(orgId: string, day: string): string {
  return `org:${orgId}:events:${day}`; // zset — member DomainEvent (json), score = at (ms)
}

// AI (lib/ai). Settings per workspace; one stored output ("artifact") per
// feature + period; a usage tally per month; a short lock per running job.
export function aiSettingsKey(orgId: string): string {
  return `org:${orgId}:ai:settings`; // hash — AiSettings (lib/ai/settings.ts)
}

export function aiArtifactKey(orgId: string, feature: string, periodKey: string): string {
  return `org:${orgId}:ai:artifact:${feature}:${periodKey}`; // json — Artifact (lib/ai/feature.ts)
}

export function aiArtifactIndexKey(orgId: string, feature: string): string {
  return `org:${orgId}:ai:artifacts:${feature}`; // zset — periodKey, score = period start (ms)
}

export function aiUsageKey(orgId: string, month: string): string {
  return `org:${orgId}:ai:usage:${month}`; // hash — calls, inputTokens, outputTokens, costMicros (+ per feature)
}

export function aiLockKey(lockId: string): string {
  return `ai:lock:${lockId}`; // string, TTL — held while one feature runs for one org + period
}

// A ticket's own history, newest first, capped. Keyed by ticket id only (not
// board), so it survives the ticket being moved to another board later.
export function ticketHistoryKey(orgId: string, ticketId: string): string {
  return `org:${orgId}:ticket:${ticketId}:history`; // list — DomainEvent (json), newest first
}

// Highlighted cards (lib/highlights-store.ts). Personal: one set per user per
// board, at most MAX_HIGHLIGHTS_PER_BOARD. Never part of the ticket JSON.
export function boardHighlightsKey(orgId: string, boardId: string, userId: string): string {
  return `org:${orgId}:board:${boardId}:highlights:${userId}`; // zset — ticketId, score = highlighted at (ms)
}
