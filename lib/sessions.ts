// Pure session derivation: no DB, no clock. Callers supply every timestamp.

export type DeriveInput = {
  prev: { totalMinutes: number; capturedAt: Date } | null;
  next: { totalMinutes: number; capturedAt: Date };
  openSession: { id: number; startedAt: Date } | null;
  lastIncreaseAt: Date | null;
};

export type SyncOp =
  | { op: "ignore"; reason: "duplicate" | "noChange" | "glitch" }
  | { op: "open"; startedAt: Date; minutes: number }
  | { op: "extend"; minutes: number; lastIncreaseAt: Date }
  | { op: "close"; endedAt: Date };

// shortcut: fixed 15-minute close window, revisit if sub-10-minute sessions matter
const CLOSE_WINDOW_MS = 15 * 60_000;
// Slack on the glitch cap: Steam can report a chunk slightly larger than wall clock.
const GLITCH_SLACK_MS = 15 * 60_000;

export function isStale(lastIncreaseAt: Date, now: Date): boolean {
  return now.getTime() - lastIncreaseAt.getTime() >= CLOSE_WINDOW_MS;
}

export function deriveSnapshot(input: DeriveInput): SyncOp[] {
  const { prev, next, openSession, lastIncreaseAt } = input;
  const elapsedMs = prev ? next.capturedAt.getTime() - prev.capturedAt.getTime() : 0;

  if (prev && elapsedMs === 0) return [{ op: "ignore", reason: "duplicate" }];

  const delta = prev ? next.totalMinutes - prev.totalMinutes : 0;

  if (delta === 0) {
    const stale = openSession && lastIncreaseAt ? isStale(lastIncreaseAt, next.capturedAt) : false;
    if (stale && lastIncreaseAt) return [{ op: "close", endedAt: lastIncreaseAt }];
    return [{ op: "ignore", reason: "noChange" }];
  }

  if (delta < 0 || delta > elapsedMs / 60_000 + GLITCH_SLACK_MS / 60_000) {
    return [{ op: "ignore", reason: "glitch" }];
  }

  const stale = Boolean(openSession && lastIncreaseAt && isStale(lastIncreaseAt, next.capturedAt));

  if (stale && lastIncreaseAt) {
    return [
      { op: "close", endedAt: lastIncreaseAt },
      { op: "open", startedAt: prev!.capturedAt, minutes: delta },
    ];
  }

  if (openSession) {
    return [{ op: "extend", minutes: delta, lastIncreaseAt: next.capturedAt }];
  }

  return [{ op: "open", startedAt: prev!.capturedAt, minutes: delta }];
}
