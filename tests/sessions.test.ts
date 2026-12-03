import { describe, it, expect } from "vitest";
import { deriveSnapshot, isStale } from "../lib/sessions";

const T0 = new Date("2026-11-29T10:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const prev = (total: number, at: Date) => ({ totalMinutes: total, capturedAt: at });
const nextOf = (total: number, at: Date) => ({ totalMinutes: total, capturedAt: at });

describe("deriveSnapshot", () => {
  it("ignores an exact duplicate snapshot (retry after cold start)", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(600, min(0)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "ignore", reason: "duplicate" }]);
  });

  it("opens a session started at the previous snapshot when total rises", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(605, min(5)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 5 }]);
  });

  it("extends an open session when total rises again", () => {
    const ops = deriveSnapshot({
      prev: prev(605, min(5)),
      next: nextOf(610, min(10)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(5),
    });
    expect(ops).toEqual([{ op: "extend", minutes: 5, lastIncreaseAt: min(10) }]);
  });

  it("does nothing when the total is unchanged and the session is fresh", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(10)),
      next: nextOf(610, min(15)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([{ op: "ignore", reason: "noChange" }]);
  });

  it("closes an open session 15 minutes after the last increase", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(25)),
      next: nextOf(610, min(30)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([{ op: "close", endedAt: min(10) }]);
  });

  it("accepts a large delta that fits the elapsed window (Steam reports on exit)", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(660, min(60)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 60 }]);
  });

  it("accepts a big delta after a multi-day outage", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(2600, min(60 * 24 * 3)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 2000 }]);
  });

  it("rejects a delta larger than elapsed time plus 15 minutes as a glitch", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(5000, min(5)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "ignore", reason: "glitch" }]);
  });

  it("closes a stale session and opens a new one when activity resumes later", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(120)),
      next: nextOf(620, min(125)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([
      { op: "close", endedAt: min(10) },
      { op: "open", startedAt: min(120), minutes: 10 },
    ]);
  });
});

describe("isStale", () => {
  it("is false at 14 minutes and true at 15", () => {
    expect(isStale(min(0), min(14))).toBe(false);
    expect(isStale(min(0), min(15))).toBe(true);
  });
});
