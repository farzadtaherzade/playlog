import { describe, it, expect } from "vitest";
import { weekStart, monthStart } from "../lib/time";

describe("time buckets", () => {
  it("starts the week on Monday in the configured timezone", () => {
    // 2026-11-29T22:00Z is Monday 01:30 in Asia/Tehran (UTC+3:30)
    expect(weekStart(new Date("2026-11-29T22:00:00Z"), "Asia/Tehran").toISOString())
      .toBe("2026-11-29T20:30:00.000Z");
  });
  it("starts the month at local midnight, not UTC midnight", () => {
    expect(monthStart(new Date("2026-11-15T00:00:00Z"), "Asia/Tehran").toISOString())
      .toBe("2026-10-31T20:30:00.000Z");
  });
});
