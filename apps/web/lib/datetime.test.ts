import { describe, expect, it } from "vitest";

import {
  addDays,
  formatCountdown,
  formatDateInZone,
  formatDateKey,
  formatDateKeyLong,
  formatTimeInZone,
  hourInZone,
  localDateKey,
  todayKey,
  weekdayOf,
} from "./datetime";

const KOLKATA = "Asia/Kolkata";

describe("localDateKey", () => {
  it("uses the shop's zone, not UTC, around midnight", () => {
    // 20:00 UTC on 14 Dec is 01:30 on 15 Dec in Kolkata (+05:30).
    expect(localDateKey("2026-12-14T20:00:00.000Z", KOLKATA)).toBe("2026-12-15");
    expect(localDateKey("2026-12-14T20:00:00.000Z", "UTC")).toBe("2026-12-14");
  });

  it("returns an empty string for an invalid instant", () => {
    expect(localDateKey("not-a-date", KOLKATA)).toBe("");
  });

  it("derives today from the given clock", () => {
    expect(todayKey(KOLKATA, new Date("2026-12-15T02:00:00.000Z"))).toBe("2026-12-15");
    expect(todayKey(KOLKATA, new Date("2026-12-15T20:00:00.000Z"))).toBe("2026-12-16");
  });
});

describe("calendar arithmetic", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("returns the weekday of a date key", () => {
    // Tuesday, the shop's weekly off.
    expect(weekdayOf("2026-12-15")).toBe(2);
    expect(weekdayOf("2026-12-20")).toBe(0);
  });

  it("formats a date key as a short calendar label", () => {
    expect(formatDateKey("2026-12-15")).toBe("Tue 15 Dec");
    expect(formatDateKeyLong("2026-12-15")).toBe("Tuesday, 15 December 2026");
  });
});

describe("instants in the shop zone", () => {
  it("formats times as 12-hour with AM/PM", () => {
    expect(formatTimeInZone("2026-12-15T05:00:00.000Z", KOLKATA)).toBe("10:30 AM");
    expect(formatTimeInZone("2026-12-15T14:30:00.000Z", KOLKATA)).toBe("8:00 PM");
  });

  it("formats dates from the instant, not from UTC", () => {
    // 20:00 UTC on 14 Dec is already 15 Dec in Kolkata.
    expect(formatDateInZone("2026-12-14T20:00:00.000Z", KOLKATA)).toBe("Tue 15 Dec");
  });

  it("reads the hour in the shop zone", () => {
    expect(hourInZone("2026-12-15T05:00:00.000Z", KOLKATA)).toBe(10);
    expect(hourInZone("2026-12-15T18:30:00.000Z", KOLKATA)).toBe(0);
  });
});

describe("formatCountdown", () => {
  it("formats mm:ss and rounds up", () => {
    expect(formatCountdown(299_000)).toBe("04:59");
    expect(formatCountdown(300_000)).toBe("05:00");
    expect(formatCountdown(59_001)).toBe("01:00");
  });

  it("never shows a negative timer", () => {
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatCountdown(-5000)).toBe("00:00");
  });
});
