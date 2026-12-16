import { describe, expect, it } from "vitest";
import { nextAttemptAt, retryDelaySeconds } from "./retry";

describe("retryDelaySeconds", () => {
  it("doubles from one minute and caps at an hour", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(retryDelaySeconds)).toEqual([
      60, 120, 240, 480, 960, 1920, 3600, 3600,
    ]);
  });

  it("treats a non-positive or invalid attempt as the first", () => {
    expect(retryDelaySeconds(0)).toBe(60);
    expect(retryDelaySeconds(-3)).toBe(60);
    expect(retryDelaySeconds(Number.NaN)).toBe(60);
  });
});

describe("nextAttemptAt", () => {
  it("adds the backoff to the passed clock", () => {
    const now = new Date("2026-12-16T10:00:00.000Z");

    expect(nextAttemptAt(now, 1).toISOString()).toBe("2026-12-16T10:01:00.000Z");
    expect(nextAttemptAt(now, 3).toISOString()).toBe("2026-12-16T10:04:00.000Z");
    expect(now.toISOString()).toBe("2026-12-16T10:00:00.000Z");
  });
});
