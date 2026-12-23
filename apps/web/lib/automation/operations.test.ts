import { describe, expect, it } from "vitest";

import {
  cashUpDueDays,
  cashUpTrigger,
  failureBucket,
  isoWeekKey,
  mondayOf,
  normaliseFailureCode,
  parseClockTime,
  shopClosingTime,
  weeklyReportWindow,
} from "./operations";

const TZ = "Asia/Kolkata";

/** 21:00 IST on 17 Dec 2026 (a Thursday). */
const NOW = new Date("2026-12-17T15:30:00.000Z");

const HOURS = [
  { staffId: null, weekday: 4, opensAt: "09:00", closesAt: "21:00" },
  { staffId: null, weekday: 5, opensAt: "09:00", closesAt: "20:00" },
  { staffId: "staff-1", weekday: 4, opensAt: "10:00", closesAt: "22:00" },
];

describe("parseClockTime", () => {
  it("accepts a real 24 h time and pads it", () => {
    expect(parseClockTime("9:05")).toBe("09:05");
    expect(parseClockTime("21:00")).toBe("21:00");
    expect(parseClockTime("00:00")).toBe("00:00");
  });

  it("rejects anything else instead of guessing", () => {
    expect(parseClockTime("")).toBeNull();
    expect(parseClockTime("24:00")).toBeNull();
    expect(parseClockTime("9:60")).toBeNull();
    expect(parseClockTime("nine")).toBeNull();
    expect(parseClockTime(900)).toBeNull();
    expect(parseClockTime(undefined)).toBeNull();
  });
});

describe("shopClosingTime", () => {
  it("uses the shop-wide hours and the latest valid close", () => {
    expect(
      shopClosingTime({ dateKey: "2026-12-17", weekday: 4, workingHours: HOURS, holidays: [] }),
    ).toBe("21:00");
  });

  it("falls back to staff hours when there is no shop-wide row", () => {
    expect(
      shopClosingTime({
        dateKey: "2026-12-17",
        weekday: 4,
        workingHours: HOURS.filter((row) => row.staffId !== null),
        holidays: [],
      }),
    ).toBe("22:00");
  });

  it("returns null on a closed day and honours a holiday's own close", () => {
    expect(
      shopClosingTime({
        dateKey: "2026-12-25",
        weekday: 5,
        workingHours: HOURS,
        holidays: [{ date: "2026-12-25", isClosed: true, opensAt: null, closesAt: null }],
      }),
    ).toBeNull();

    expect(
      shopClosingTime({
        dateKey: "2026-12-25",
        weekday: 5,
        workingHours: HOURS,
        holidays: [{ date: "2026-12-25", isClosed: false, opensAt: "10:00", closesAt: "16:00" }],
      }),
    ).toBe("16:00");
  });

  it("ignores malformed rows rather than treating them as a close", () => {
    expect(
      shopClosingTime({
        dateKey: "2026-12-17",
        weekday: 4,
        workingHours: [{ staffId: null, weekday: 4, opensAt: "09:00", closesAt: "later" }],
        holidays: [],
      }),
    ).toBeNull();
  });
});

describe("A14 cash-up timing", () => {
  const closingTimeFor = (day: string) =>
    shopClosingTime({
      dateKey: day,
      weekday: new Date(`${day}T12:00:00.000Z`).getUTCDay(),
      workingHours: [
        { staffId: null, weekday: 3, opensAt: "09:00", closesAt: "21:00" },
        { staffId: null, weekday: 4, opensAt: "09:00", closesAt: "21:00" },
      ],
      holidays: [],
    });

  it("fires at closing, not before", () => {
    expect(cashUpDueDays({ now: new Date("2026-12-17T15:29:00.000Z"), timeZone: TZ, closingTimeFor }))
      .toEqual([]);
    expect(cashUpDueDays({ now: NOW, timeZone: TZ, closingTimeFor })).toEqual(["2026-12-17"]);
  });

  it("keeps firing in the catch-up window, including after midnight", () => {
    // 00:30 IST the next day: still inside 21:00 + 6 h.
    expect(
      cashUpDueDays({
        now: new Date("2026-12-17T19:00:00.000Z"),
        timeZone: TZ,
        closingTimeFor,
      }),
    ).toEqual(["2026-12-17"]);

    // 03:30 IST: outside the 6 h catch-up.
    expect(
      cashUpDueDays({
        now: new Date("2026-12-17T22:00:00.000Z"),
        timeZone: TZ,
        closingTimeFor,
      }),
    ).toEqual([]);
  });

  it("lets the owner override the report time", () => {
    expect(
      cashUpDueDays({
        now: new Date("2026-12-17T14:00:00.000Z"), // 19:30 IST
        timeZone: TZ,
        closingTimeFor,
        overrideTime: "19:00",
      }),
    ).toEqual(["2026-12-17"]);

    expect(
      cashUpDueDays({
        now: new Date("2026-12-17T14:00:00.000Z"),
        timeZone: TZ,
        closingTimeFor,
        overrideTime: "20:00",
      }),
    ).toEqual([]);
  });

  it("resolves the trigger instant in the shop zone", () => {
    expect(
      cashUpTrigger({ dateKey: "2026-12-17", closingTime: "21:00", timeZone: TZ })?.toISOString(),
    ).toBe("2026-12-17T15:30:00.000Z");
  });
});

describe("A25 ISO week and Monday morning", () => {
  it("keys weeks by their Thursday, across the year boundary", () => {
    expect(isoWeekKey("2026-12-17")).toBe("2026-W51");
    expect(isoWeekKey("2026-12-28")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
  });

  it("finds the Monday of a date", () => {
    expect(mondayOf("2026-12-17")).toBe("2026-12-14");
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
  });

  it("is due only on Monday morning, with a bounded catch-up", () => {
    // Monday 21 Dec 2026, 09:00 IST = 03:30 UTC.
    const due = weeklyReportWindow({ now: new Date("2026-12-21T03:30:00.000Z"), timeZone: TZ });

    expect(due).toMatchObject({
      reportMonday: "2026-12-21",
      fromDay: "2026-12-14",
      toDay: "2026-12-20",
      weekKey: "2026-W51",
    });
    expect(due?.triggerAt.toISOString()).toBe("2026-12-21T03:30:00.000Z");

    // 08:59 IST: not yet.
    expect(weeklyReportWindow({ now: new Date("2026-12-21T03:29:00.000Z"), timeZone: TZ })).toBeNull();
    // Tuesday 08:00 IST: inside the 48 h catch-up, same reported week.
    expect(
      weeklyReportWindow({ now: new Date("2026-12-22T02:30:00.000Z"), timeZone: TZ })?.weekKey,
    ).toBe("2026-W51");
    // Wednesday 10:00 IST: outside.
    expect(weeklyReportWindow({ now: new Date("2026-12-23T04:30:00.000Z"), timeZone: TZ })).toBeNull();
  });

  it("follows the owner-configured time", () => {
    expect(
      weeklyReportWindow({
        now: new Date("2026-12-21T02:00:00.000Z"), // 07:30 IST
        timeZone: TZ,
        time: "07:00",
      })?.weekKey,
    ).toBe("2026-W51");
    expect(
      weeklyReportWindow({
        now: new Date("2026-12-21T02:00:00.000Z"),
        timeZone: TZ,
        time: "10:00",
      }),
    ).toBeNull();
  });
});

describe("A26 failure signature", () => {
  it("keeps a short word-only code and drops numbers and addresses", () => {
    expect(normaliseFailureCode("channel_unavailable: recipient_invalid")).toBe(
      "channel_unavailable",
    );
    // The number is redacted to a word: no digits survive into the key/label.
    expect(normaliseFailureCode("Could not send to +919876543210")).toBe(
      "could_not_send_to_number",
    );
    expect(normaliseFailureCode("owner@example.test bounced")).toBe("email_bounced");
    expect(normaliseFailureCode("  ")).toBe("unknown");
    expect(normaliseFailureCode(null)).toBe("unknown");
  });

  it("caps the code length", () => {
    expect(normaliseFailureCode("a".repeat(100))).toBe("a".repeat(40));
  });

  it("buckets an instant by whole hour", () => {
    expect(failureBucket("2026-12-17T15:30:00.000Z")).toBe(
      failureBucket("2026-12-17T15:59:59.000Z"),
    );
    expect(failureBucket("2026-12-17T16:00:00.000Z")).not.toBe(
      failureBucket("2026-12-17T15:00:00.000Z"),
    );
    expect(failureBucket("not-a-date")).toBeNull();
    expect(failureBucket(null)).toBeNull();
  });
});
