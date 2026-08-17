import "server-only";
import { kv } from "@vercel/kv";
import { entryIndexKey, eowEntryKey, orgEowIndexKey } from "@/lib/kv-keys";

export type EowEntry = {
  userId: string;
  authorEmail: string; // denormalized so the org feed can show the author
  orgId: string;
  weekKey: string; // ISO week, e.g. "2026-W33"
  startDate: string; // Monday, YYYY-MM-DD (UTC)
  endDate: string; // Sunday, YYYY-MM-DD (UTC)
  content: string;
  sourceDates: string[]; // EOD dates rolled up into this summary
  generatedBy: "agent" | "manual";
  createdAt: number;
  updatedAt: number;
};

// ISO week number (Mon-Sun, UTC) for the given date.
export function weekKeyFor(date: string): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  // Shift to the Thursday of this week — ISO weeks are identified by the year
  // that owns their Thursday, which sidesteps year-boundary edge cases.
  const dayNum = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setUTCDate(d.getUTCDate() - dayNum + 3);
  const isoYear = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - jan4DayNum);
  const weekNum = Math.round((d.getTime() - week1Monday.getTime()) / (7 * 86400000)) + 1;
  return `${isoYear}-W${String(weekNum).padStart(2, "0")}`;
}

export function currentWeekKey(now: Date = new Date()): string {
  return weekKeyFor(now.toISOString().slice(0, 10));
}

export function previousWeekKey(now: Date = new Date()): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() - 7);
  return weekKeyFor(d.toISOString().slice(0, 10));
}

export function isValidWeekKey(weekKey: string): boolean {
  if (!/^\d{4}-W\d{2}$/.test(weekKey)) return false;
  const [, weekNum] = weekKey.split("-W");
  const n = Number(weekNum);
  return n >= 1 && n <= 53 && weekKeyFor(weekRange(weekKey).startDate) === weekKey;
}

// Monday..Sunday (UTC) date range for an ISO week key.
export function weekRange(weekKey: string): { startDate: string; endDate: string } {
  const [yearStr, weekStr] = weekKey.split("-W");
  const isoYear = Number(yearStr);
  const weekNum = Number(weekStr);

  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - jan4DayNum);

  const start = new Date(week1Monday);
  start.setUTCDate(week1Monday.getUTCDate() + (weekNum - 1) * 7);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);

  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

// EOD dates (score = YYYYMMDD) for a user that fall within an ISO week.
export async function eodDatesInWeek(userId: string, weekKey: string): Promise<string[]> {
  const { startDate, endDate } = weekRange(weekKey);
  const minScore = Number(startDate.replaceAll("-", ""));
  const maxScore = Number(endDate.replaceAll("-", ""));
  return kv.zrange<string[]>(entryIndexKey(userId), minScore, maxScore, { byScore: true });
}

export const EOW_PAGE_SIZE = 10;

export type EowPage = {
  entries: EowEntry[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export async function getOrgEowEntriesPage(
  orgId: string,
  page: number,
  pageSize: number = EOW_PAGE_SIZE
): Promise<EowPage> {
  const start = page * pageSize;
  const stop = start + pageSize - 1;

  const [refs, total] = await Promise.all([
    kv.zrange<string[]>(orgEowIndexKey(orgId), start, stop, { rev: true }),
    kv.zcard(orgEowIndexKey(orgId)),
  ]);

  const entries = refs.length
    ? await Promise.all(
        refs.map((ref) => {
          const sep = ref.indexOf("#");
          return kv.get<EowEntry>(eowEntryKey(ref.slice(sep + 1), ref.slice(0, sep)));
        })
      )
    : [];

  return {
    entries: entries.filter((e): e is EowEntry => e !== null),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
