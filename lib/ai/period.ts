// Time windows in a workspace's own time zone ("yesterday in IST"). Pure.
// A period is [from, to) in epoch ms plus a stable key for storage.

export type Period = {
  kind: "day" | "week";
  key: string; // "2026-12-10" (day) or "2026-W50" (ISO week, Monday-based)
  from: number; // epoch ms, inclusive
  to: number; // epoch ms, exclusive
  timezone: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Offset (ms) of `timeZone` from UTC at instant `ms`: local wall-clock − UTC.
export function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// The instant local midnight starts on `ymd` in `timeZone` (handles DST).
export function zonedMidnight(ymd: string, timeZone: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - zoneOffsetMs(guess, timeZone);
  t = guess - zoneOffsetMs(t, timeZone); // second pass settles DST edges
  return t;
}

// The local calendar date (YYYY-MM-DD) of instant `ms` in `timeZone`.
export function localDate(ms: number, timeZone: string): string {
  return new Date(ms + zoneOffsetMs(ms, timeZone)).toISOString().slice(0, 10);
}

// Local hour (0–23) of instant `ms` in `timeZone`.
export function localHour(ms: number, timeZone: string): number {
  return new Date(ms + zoneOffsetMs(ms, timeZone)).getUTCHours();
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

export function dayPeriod(ymd: string, timeZone: string): Period {
  return {
    kind: "day",
    key: ymd,
    from: zonedMidnight(ymd, timeZone),
    to: zonedMidnight(addDays(ymd, 1), timeZone),
    timezone: timeZone,
  };
}

// "Yesterday" relative to `now`, in the workspace's zone.
export function previousDay(now: number, timeZone: string): Period {
  return dayPeriod(addDays(localDate(now, timeZone), -1), timeZone);
}

// ISO week (Mon–Sun, local) containing `ymd`.
export function weekPeriod(ymd: string, timeZone: string): Period {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Mon = 0
  const monday = addDays(ymd, -dow);
  // ISO week number: the week holding the year's first Thursday is week 1.
  const thursday = new Date(Date.UTC(y, m - 1, d) + (3 - dow) * DAY_MS);
  const isoYear = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(isoYear, 0, 1)) / DAY_MS / 7) + 1;
  return {
    kind: "week",
    key: `${isoYear}-W${String(week).padStart(2, "0")}`,
    from: zonedMidnight(monday, timeZone),
    to: zonedMidnight(addDays(monday, 7), timeZone),
    timezone: timeZone,
  };
}
