import "server-only";
import { kv } from "@vercel/kv";
import { entryKey, entryIndexKey, orgEodDatesKey, orgEodKey, orgEntryIndexKey } from "@/lib/kv-keys";
import { recordEvent } from "@/lib/events/log";
import type { Via } from "@/lib/events/types";

export type EodEntry = {
  userId: string;
  authorEmail: string; // denormalized so the org feed can show the author
  orgId: string;
  date: string; // YYYY-MM-DD, UTC calendar day
  content: string;
  createdAt: number;
  updatedAt: number;
};

export function todayDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function yesterdayDateKey(now: Date = new Date()): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// True only for a real YYYY-MM-DD calendar day (UTC). Rejects bad formats and
// impossible dates like 2026-02-30 (which Date would otherwise roll forward).
export function isValidDateKey(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

// The author of an entry. Always comes from the caller's session / user record,
// never from request input.
export type EodAuthor = { userId: string; email: string; orgId: string; via?: Via };

// ---- storage: one EOD per workspace, per person, per day -------------------------
// Entries live at org:{orgId}:eod:{userId}:{date}. Entries written before
// workspaces live at eod:user:{userId}:entry:{date}; each carries the orgId it
// was written in, and is read only in that workspace. Writes always use the new
// key, so old entries move over as they're edited.

async function legacyEntry(orgId: string, userId: string, date: string): Promise<EodEntry | null> {
  const e = await kv.get<EodEntry>(entryKey(userId, date));
  return e && e.orgId === orgId ? e : null;
}

export async function getEntry(orgId: string, userId: string, date: string): Promise<EodEntry | null> {
  return (await kv.get<EodEntry>(orgEodKey(orgId, userId, date))) ?? (await legacyEntry(orgId, userId, date));
}

// The workspace a user's pre-workspace entries belong to (they all share one:
// before workspaces each user had exactly one), or null if they have none.
async function legacyHome(userId: string): Promise<string | null> {
  const [latest] = await kv.zrange<string[]>(entryIndexKey(userId), 0, 0, { rev: true });
  if (!latest) return null;
  return (await kv.get<EodEntry>(entryKey(userId, String(latest))))?.orgId ?? null;
}

// All of a user's EOD dates in a workspace, newest first (new + pre-workspace).
async function entryDates(orgId: string, userId: string): Promise<string[]> {
  const [current, home] = await Promise.all([
    kv.zrange<string[]>(orgEodDatesKey(orgId, userId), 0, -1, { rev: true }),
    legacyHome(userId),
  ]);
  const legacy = home === orgId ? await kv.zrange<string[]>(entryIndexKey(userId), 0, -1, { rev: true }) : [];
  return Array.from(new Set([...current, ...legacy].map(String))).sort().reverse();
}

// EOD dates in [from, to] (YYYY-MM-DD, inclusive) for a user in a workspace.
export async function entryDatesBetween(orgId: string, userId: string, from: string, to: string): Promise<string[]> {
  return (await entryDates(orgId, userId)).filter((d) => d >= from && d <= to).sort();
}

export type SaveEntryResult = { entry: EodEntry } | { error: string; status: number };

// The one place EOD save rules live (used by the web route and the MCP tool):
// - `date` is optional and defaults to today (UTC); future days are rejected.
// - Today's and yesterday's entries are editable (upsert). Older days are write-once.
// - `append: true` adds the content under the existing entry instead of replacing it.
export async function saveEntry(
  author: EodAuthor,
  input: { content?: unknown; date?: unknown; append?: boolean },
  now: Date = new Date()
): Promise<SaveEntryResult> {
  const trimmed = typeof input.content === "string" ? input.content.trim() : "";
  if (!trimmed) return { error: "Content is required.", status: 400 };

  const today = todayDateKey(now);

  if (input.date !== undefined && input.date !== null) {
    if (typeof input.date !== "string" || !isValidDateKey(input.date)) {
      return { error: "Invalid date.", status: 400 };
    }
    if (input.date > today) {
      return { error: "Cannot add an EOD for a future date.", status: 400 };
    }
  }

  const date = typeof input.date === "string" ? input.date : today;
  const existing = await getEntry(author.orgId, author.userId, date);

  if (date !== today && date !== yesterdayDateKey(now) && existing) {
    return { error: "An EOD already exists for that day.", status: 409 };
  }

  const content = input.append && existing ? `${existing.content}\n\n${trimmed}` : trimmed;

  const ts = now.getTime();
  const entry: EodEntry = {
    userId: author.userId,
    authorEmail: author.email,
    orgId: author.orgId,
    date,
    content,
    createdAt: existing?.createdAt ?? ts,
    updatedAt: ts,
  };

  const score = Number(date.replaceAll("-", ""));
  await Promise.all([
    kv.set(orgEodKey(author.orgId, author.userId, date), entry),
    kv.zadd(orgEodDatesKey(author.orgId, author.userId), { score, member: date }),
    // Add to the org-wide feed so the whole team sees it.
    kv.zadd(orgEntryIndexKey(author.orgId), { score, member: `${date}#${author.userId}` }),
  ]);
  await recordEvent(author.orgId, author, { type: "eod.saved", date, created: !existing });

  return { entry };
}

export const ENTRIES_PAGE_SIZE = 10;

export type EntriesPage = {
  entries: EodEntry[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

// One person's entries in a workspace, newest first.
export async function getEntriesPage(
  orgId: string,
  userId: string,
  page: number,
  pageSize: number = ENTRIES_PAGE_SIZE
): Promise<EntriesPage> {
  const all = await entryDates(orgId, userId);
  const total = all.length;
  const dates = all.slice(page * pageSize, page * pageSize + pageSize);

  const entries = dates.length ? await Promise.all(dates.map((date) => getEntry(orgId, userId, date))) : [];

  return {
    entries: entries.filter((e): e is EodEntry => e !== null),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

// Org-wide feed: every member's entries, newest first. Reads the org index of
// `${date}#${userId}` refs and resolves each back to the authored entry.
export async function getOrgEntriesPage(
  orgId: string,
  page: number,
  pageSize: number = ENTRIES_PAGE_SIZE
): Promise<EntriesPage> {
  const start = page * pageSize;
  const stop = start + pageSize - 1;

  const [refs, total] = await Promise.all([
    kv.zrange<string[]>(orgEntryIndexKey(orgId), start, stop, { rev: true }),
    kv.zcard(orgEntryIndexKey(orgId)),
  ]);

  const entries = refs.length
    ? await Promise.all(
        refs.map((ref) => {
          const sep = ref.indexOf("#");
          return getEntry(orgId, ref.slice(sep + 1), ref.slice(0, sep));
        })
      )
    : [];

  return {
    entries: entries.filter((e): e is EodEntry => e !== null),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
