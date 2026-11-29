// Bucket boundaries are computed in a configured timezone, never in UTC.

const DAY = 86_400_000;

function parts(at: Date, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second") };
}

/** Instant that, in `tz`, reads as `localMs` (a Date.UTC-shaped wall clock). */
function fromLocalWallClock(localMs: number, at: Date, tz: string): Date {
  const { y, m, d, h, mi, s } = parts(at, tz);
  const offset = Date.UTC(y, m - 1, d, h, mi, s) - at.getTime();
  const first = new Date(localMs - offset);
  // Re-derive with the offset in force at the candidate instant (DST edges).
  const p2 = parts(first, tz);
  const offset2 = Date.UTC(p2.y, p2.m - 1, p2.d, p2.h, p2.mi, p2.s) - first.getTime();
  return new Date(localMs - offset2);
}

export function weekStart(d: Date, tz: string): Date {
  const { y, m, d: day } = parts(d, tz);
  const localMidnight = Date.UTC(y, m - 1, day);
  const weekday = new Date(localMidnight).getUTCDay(); // 0=Sun
  const sinceMonday = (weekday + 6) % 7;
  return fromLocalWallClock(localMidnight - sinceMonday * DAY, d, tz);
}

export function monthStart(d: Date, tz: string): Date {
  const { y, m } = parts(d, tz);
  return fromLocalWallClock(Date.UTC(y, m - 1, 1), d, tz);
}
