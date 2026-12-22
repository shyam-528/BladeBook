import { describe, expect, it } from "vitest";

import {
  dayKeysBetween,
  mergeIntervals,
  parseClockMinutes,
  shareOf,
  summariseChairUtilisation,
  summariseNoShowRate,
  summarisePeakHours,
  summariseRepeatRate,
  summariseRevenue,
} from "./insights";

const IST = "Asia/Kolkata";

describe("dayKeysBetween", () => {
  it("lists one inclusive day", () => {
    expect(dayKeysBetween("2026-12-22", "2026-12-22")).toEqual(["2026-12-22"]);
  });

  it("crosses months and years", () => {
    expect(dayKeysBetween("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("handles a leap day", () => {
    expect(dayKeysBetween("2028-02-28", "2028-03-01")).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
    ]);
  });

  it("rejects an invalid or reversed range", () => {
    expect(dayKeysBetween("2026-02-30", "2026-03-01")).toEqual([]);
    expect(dayKeysBetween("2026-12-22", "2026-12-21")).toEqual([]);
    expect(dayKeysBetween("", "")).toEqual([]);
  });
});

describe("shareOf", () => {
  it("reports null instead of NaN for a zero denominator", () => {
    expect(shareOf(3, 0)).toEqual({ percent: null, rawPercent: null, capped: false });
    expect(shareOf(0, 0).percent).toBeNull();
  });

  it("rounds to one decimal and caps the display at 100", () => {
    expect(shareOf(1, 3).percent).toBe(33.3);
    expect(shareOf(2, 3).percent).toBe(66.7);
    expect(shareOf(9, 6)).toEqual({ percent: 100, rawPercent: 150, capped: true });
  });

  it("treats malformed values as zero", () => {
    expect(shareOf(Number.NaN, 10).percent).toBe(0);
    expect(shareOf(-5, 10).percent).toBe(0);
    expect(shareOf(5, Number.NaN).percent).toBeNull();
  });
});

describe("parseClockMinutes", () => {
  it("parses HH:MM and HH:MM:SS", () => {
    expect(parseClockMinutes("09:30")).toBe(570);
    expect(parseClockMinutes("09:30:45")).toBe(570);
    expect(parseClockMinutes("00:00")).toBe(0);
    expect(parseClockMinutes("23:59")).toBe(1439);
  });

  it("rejects invalid times", () => {
    expect(parseClockMinutes("24:00")).toBeNull();
    expect(parseClockMinutes("9:60")).toBeNull();
    expect(parseClockMinutes("abc")).toBeNull();
    expect(parseClockMinutes("")).toBeNull();
  });
});

describe("mergeIntervals", () => {
  it("counts overlapping and touching shifts once", () => {
    expect(
      mergeIntervals([
        { start: 540, end: 780 },
        { start: 720, end: 1020 },
        { start: 1020, end: 1080 },
      ]),
    ).toEqual([{ start: 540, end: 1080 }]);
  });

  it("drops empty intervals and keeps separate shifts", () => {
    expect(
      mergeIntervals([
        { start: 600, end: 600 },
        { start: 300, end: 400 },
        { start: 100, end: 200 },
      ]),
    ).toEqual([
      { start: 100, end: 200 },
      { start: 300, end: 400 },
    ]);
  });
});

describe("summariseRevenue", () => {
  it("returns zero days and no money for empty data", () => {
    const result = summariseRevenue({
      fromDay: "2026-12-21",
      toDay: "2026-12-22",
      timeZone: IST,
      payments: [],
      refunds: [],
    });

    expect(result).toMatchObject({
      capturedPaise: 0,
      refundedPaise: 0,
      netPaise: 0,
      paymentCount: 0,
      refundCount: 0,
      hasMoney: false,
    });
    expect(result.days).toEqual([
      { day: "2026-12-21", capturedPaise: 0, refundedPaise: 0, netPaise: 0 },
      { day: "2026-12-22", capturedPaise: 0, refundedPaise: 0, netPaise: 0 },
    ]);
  });

  it("sums integer paise per shop day and subtracts only processed refunds", () => {
    const result = summariseRevenue({
      fromDay: "2026-12-21",
      toDay: "2026-12-22",
      timeZone: IST,
      payments: [
        // 10:30 IST on the 21st
        {
          amountPaise: 10_000,
          status: "captured",
          capturedAt: "2026-12-21T05:00:00.000Z",
          createdAt: "2026-12-21T04:59:00.000Z",
        },
        // 01:30 IST on the 22nd although still the 21st in UTC
        {
          amountPaise: 5_000,
          status: "captured",
          capturedAt: "2026-12-21T20:00:00.000Z",
          createdAt: "2026-12-21T19:59:00.000Z",
        },
        {
          amountPaise: 20_001,
          status: "captured",
          capturedAt: "2026-12-22T05:00:00.000Z",
          createdAt: "2026-12-22T04:59:00.000Z",
        },
        // never received: ignored
        {
          amountPaise: 99_999,
          status: "pending",
          capturedAt: null,
          createdAt: "2026-12-21T06:00:00.000Z",
        },
        {
          amountPaise: 99_999,
          status: "failed",
          capturedAt: null,
          createdAt: "2026-12-21T06:00:00.000Z",
        },
        // outside the range
        {
          amountPaise: 7_777,
          status: "captured",
          capturedAt: "2026-12-20T05:00:00.000Z",
          createdAt: "2026-12-20T04:59:00.000Z",
        },
      ],
      refunds: [
        {
          amountPaise: 1_000,
          status: "processed",
          processedAt: "2026-12-21T06:00:00.000Z",
          createdAt: "2026-12-21T05:59:00.000Z",
        },
        {
          amountPaise: 2_500,
          status: "processed",
          processedAt: "2026-12-22T06:00:00.000Z",
          createdAt: "2026-12-22T05:59:00.000Z",
        },
        // pending is shown elsewhere, never subtracted here
        {
          amountPaise: 500,
          status: "pending",
          processedAt: null,
          createdAt: "2026-12-21T06:00:00.000Z",
        },
      ],
    });

    expect(result.days).toEqual([
      { day: "2026-12-21", capturedPaise: 10_000, refundedPaise: 1_000, netPaise: 9_000 },
      { day: "2026-12-22", capturedPaise: 25_001, refundedPaise: 2_500, netPaise: 22_501 },
    ]);
    expect(result.capturedPaise).toBe(35_001);
    expect(result.refundedPaise).toBe(3_500);
    expect(result.netPaise).toBe(31_501);
    expect(result.paymentCount).toBe(3);
    expect(result.refundCount).toBe(2);
    expect(result.hasMoney).toBe(true);
  });

  it("crosses a month boundary by shop day, not by UTC day", () => {
    const result = summariseRevenue({
      fromDay: "2026-12-31",
      toDay: "2027-01-01",
      timeZone: IST,
      payments: [
        // 01:30 IST on 1 January
        {
          amountPaise: 4_200,
          status: "captured",
          capturedAt: "2026-12-31T20:00:00.000Z",
          createdAt: "2026-12-31T19:59:00.000Z",
        },
        // 23:30 IST on 31 December
        {
          amountPaise: 1_100,
          status: "captured",
          capturedAt: "2026-12-31T18:00:00.000Z",
          createdAt: "2026-12-31T17:59:00.000Z",
        },
      ],
      refunds: [],
    });

    expect(result.days).toEqual([
      { day: "2026-12-31", capturedPaise: 1_100, refundedPaise: 0, netPaise: 1_100 },
      { day: "2027-01-01", capturedPaise: 4_200, refundedPaise: 0, netPaise: 4_200 },
    ]);
    expect(result.capturedPaise).toBe(5_300);
  });

  it("counts a payment without a capture stamp on its created day and skips malformed rows", () => {
    const result = summariseRevenue({
      fromDay: "2026-12-22",
      toDay: "2026-12-22",
      timeZone: IST,
      payments: [
        {
          amountPaise: 2_000,
          status: "refunded",
          capturedAt: null,
          createdAt: "2026-12-22T05:00:00.000Z",
        },
        {
          amountPaise: Number.NaN,
          status: "captured",
          capturedAt: "2026-12-22T05:00:00.000Z",
          createdAt: "2026-12-22T05:00:00.000Z",
        },
        {
          amountPaise: -500,
          status: "captured",
          capturedAt: "2026-12-22T05:00:00.000Z",
          createdAt: "2026-12-22T05:00:00.000Z",
        },
        {
          amountPaise: 9_999,
          status: "captured",
          capturedAt: "not-a-date",
          createdAt: "2026-12-22T05:00:00.000Z",
        },
      ],
      refunds: [],
    });

    expect(result.capturedPaise).toBe(2_000);
    expect(result.paymentCount).toBe(3);
    expect(result.netPaise).toBe(2_000);
  });
});

/** Monday 21 December 2026 to Wednesday 23 December 2026. */
const RANGE = { fromDay: "2026-12-21", toDay: "2026-12-23", timeZone: IST };

const WEEKDAY_HOURS = [1, 2, 3, 4, 5].map((weekday) => ({
  staffId: null,
  weekday,
  opensAt: "09:00:00",
  closesAt: "18:00:00",
}));

describe("summariseChairUtilisation", () => {
  it("has no percentage without staff or hours", () => {
    const result = summariseChairUtilisation({
      ...RANGE,
      staff: [],
      workingHours: [],
      appointments: [],
    });

    expect(result.rows).toEqual([]);
    expect(result.overall.percent).toBeNull();
    expect(result.overall.availableMinutes).toBe(0);
  });

  it("falls back to shop-wide hours and counts only booked statuses", () => {
    const result = summariseChairUtilisation({
      ...RANGE,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: WEEKDAY_HOURS,
      appointments: [
        {
          staffId: "s1",
          startsAt: "2026-12-21T05:00:00.000Z",
          durationMinutes: 60,
          status: "confirmed",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-22T05:00:00.000Z",
          durationMinutes: 30,
          status: "completed",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-22T06:00:00.000Z",
          durationMinutes: 60,
          status: "cancelled",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-22T06:00:00.000Z",
          durationMinutes: 60,
          status: "no_show",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-22T06:00:00.000Z",
          durationMinutes: 60,
          status: "held",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-22T06:00:00.000Z",
          durationMinutes: 60,
          status: "expired",
        },
        // outside the range
        {
          staffId: "s1",
          startsAt: "2026-12-24T05:00:00.000Z",
          durationMinutes: 60,
          status: "completed",
        },
      ],
    });

    // Three weekdays x 9 h = 1620 available minutes.
    expect(result.rows[0]).toMatchObject({
      staffId: "s1",
      displayName: "Barber A",
      bookedMinutes: 90,
      availableMinutes: 1_620,
      percent: 5.6,
      capped: false,
    });
    expect(result.overall.percent).toBe(5.6);
    expect(result.overall.bookedMinutes).toBe(90);
  });

  it("prefers a barber's own hours over the shop-wide ones", () => {
    const result = summariseChairUtilisation({
      ...RANGE,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: [
        ...WEEKDAY_HOURS,
        // Wednesday only: 10:00-14:00
        { staffId: "s1", weekday: 3, opensAt: "10:00", closesAt: "14:00" },
      ],
      appointments: [
        {
          staffId: "s1",
          startsAt: "2026-12-23T05:00:00.000Z",
          durationMinutes: 120,
          status: "in_service",
        },
      ],
    });

    expect(result.rows[0]?.availableMinutes).toBe(240);
    expect(result.rows[0]?.percent).toBe(50);
  });

  it("merges overlapping shifts", () => {
    const result = summariseChairUtilisation({
      ...RANGE,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: [
        { staffId: "s1", weekday: 3, opensAt: "09:00", closesAt: "13:00" },
        { staffId: "s1", weekday: 3, opensAt: "12:00", closesAt: "17:00" },
      ],
      appointments: [],
    });

    // Only Wednesday 23 December is in the range: 09:00-17:00 = 480, not 540.
    expect(result.rows[0]?.availableMinutes).toBe(480);
    expect(result.rows[0]?.percent).toBe(0);
  });

  it("ignores a malformed working-hours row instead of counting a full day", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-21",
      toDay: "2026-12-21",
      timeZone: IST,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: [{ staffId: "s1", weekday: 1, opensAt: "nope", closesAt: "18:00" }],
      appointments: [],
    });

    expect(result.rows[0]?.availableMinutes).toBe(0);
    expect(result.rows[0]?.percent).toBeNull();
  });

  it("excludes a closed holiday", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-25",
      toDay: "2026-12-25",
      timeZone: IST,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: WEEKDAY_HOURS,
      holidays: [{ date: "2026-12-25", isClosed: true, opensAt: null, closesAt: null }],
      appointments: [],
    });

    expect(result.rows[0]?.availableMinutes).toBe(0);
    expect(result.rows[0]?.percent).toBeNull();
  });

  it("clips the day to special holiday hours", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-25",
      toDay: "2026-12-25",
      timeZone: IST,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: WEEKDAY_HOURS,
      holidays: [{ date: "2026-12-25", isClosed: false, opensAt: "10:00", closesAt: "14:00" }],
      appointments: [],
    });

    expect(result.rows[0]?.availableMinutes).toBe(240);
  });

  it("caps the display at 100 % and keeps the raw value", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-21",
      toDay: "2026-12-21",
      timeZone: IST,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: [{ staffId: null, weekday: 1, opensAt: "09:00", closesAt: "10:00" }],
      appointments: [
        {
          staffId: "s1",
          startsAt: "2026-12-21T05:00:00.000Z",
          durationMinutes: 90,
          status: "completed",
        },
      ],
    });

    expect(result.overall).toMatchObject({
      bookedMinutes: 90,
      availableMinutes: 60,
      percent: 100,
      rawPercent: 150,
      capped: true,
    });
  });

  it("adds barbers into one weighted overall rate", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-21",
      toDay: "2026-12-21",
      timeZone: IST,
      staff: [
        { id: "s1", displayName: "Barber A" },
        { id: "s2", displayName: "Barber B" },
      ],
      workingHours: [{ staffId: "s2", weekday: 1, opensAt: "09:00", closesAt: "11:00" }],
      appointments: [
        {
          staffId: "s2",
          startsAt: "2026-12-21T05:00:00.000Z",
          durationMinutes: 60,
          status: "completed",
        },
      ],
    });

    expect(result.rows[0]).toMatchObject({ staffId: "s1", percent: null, availableMinutes: 0 });
    expect(result.rows[1]).toMatchObject({ staffId: "s2", percent: 50, availableMinutes: 120 });
    expect(result.overall.percent).toBe(50);
  });

  it("ignores appointments of staff outside the roster or outside the range", () => {
    const result = summariseChairUtilisation({
      fromDay: "2026-12-21",
      toDay: "2026-12-21",
      timeZone: IST,
      staff: [{ id: "s1", displayName: "Barber A" }],
      workingHours: [{ staffId: "s1", weekday: 1, opensAt: "09:00", closesAt: "10:00" }],
      appointments: [
        {
          staffId: "gone",
          startsAt: "2026-12-21T05:00:00.000Z",
          durationMinutes: 60,
          status: "completed",
        },
        {
          staffId: "s1",
          startsAt: "2026-12-20T05:00:00.000Z",
          durationMinutes: 60,
          status: "completed",
        },
      ],
    });

    expect(result.overall.bookedMinutes).toBe(0);
  });
});

describe("summariseRepeatRate", () => {
  it("has no percentage without completed visits", () => {
    expect(summariseRepeatRate({ ...RANGE, appointments: [] })).toEqual({
      repeatCustomers: 0,
      visitingCustomers: 0,
      percent: null,
      completedVisits: 0,
    });
  });

  it("counts a customer once, and repeats at 2+ completed visits", () => {
    const result = summariseRepeatRate({
      ...RANGE,
      appointments: [
        { customerId: "c1", status: "completed", startsAt: "2026-12-21T05:00:00.000Z" },
        { customerId: "c1", status: "completed", startsAt: "2026-12-22T05:00:00.000Z" },
        { customerId: "c2", status: "completed", startsAt: "2026-12-21T06:00:00.000Z" },
        { customerId: "c3", status: "no_show", startsAt: "2026-12-21T07:00:00.000Z" },
        { customerId: "c3", status: "cancelled", startsAt: "2026-12-21T08:00:00.000Z" },
        // completed, but outside the range
        { customerId: "c4", status: "completed", startsAt: "2026-12-24T05:00:00.000Z" },
      ],
    });

    expect(result).toEqual({
      repeatCustomers: 1,
      visitingCustomers: 2,
      percent: 50,
      completedVisits: 3,
    });
  });

  it("reports 100 % when every visitor came twice", () => {
    const result = summariseRepeatRate({
      ...RANGE,
      appointments: [
        { customerId: "c1", status: "completed", startsAt: "2026-12-21T05:00:00.000Z" },
        { customerId: "c1", status: "completed", startsAt: "2026-12-22T05:00:00.000Z" },
      ],
    });

    expect(result.percent).toBe(100);
  });
});

describe("summariseNoShowRate", () => {
  it("has no percentage without a denominator", () => {
    const result = summariseNoShowRate({
      ...RANGE,
      appointments: [
        {
          status: "cancelled",
          startsAt: "2026-12-21T05:00:00.000Z",
          cancelledAt: "2026-12-20T05:00:00.000Z",
        },
      ],
    });

    expect(result.percent).toBeNull();
    expect(result.cancelledEarly).toBe(1);
  });

  it("counts completed, no-shows and late cancellations in the denominator", () => {
    const result = summariseNoShowRate({
      ...RANGE,
      appointments: [
        { status: "completed", startsAt: "2026-12-21T05:00:00.000Z", cancelledAt: null },
        { status: "completed", startsAt: "2026-12-21T06:00:00.000Z", cancelledAt: null },
        { status: "no_show", startsAt: "2026-12-21T07:00:00.000Z", cancelledAt: null },
        // one hour before the start: inside the 2-hour window, late
        {
          status: "cancelled",
          startsAt: "2026-12-21T08:00:00.000Z",
          cancelledAt: "2026-12-21T07:00:00.000Z",
        },
        // three hours before: early, excluded
        {
          status: "cancelled",
          startsAt: "2026-12-21T09:00:00.000Z",
          cancelledAt: "2026-12-21T06:00:00.000Z",
        },
        // no recorded time: excluded, never guessed late
        { status: "cancelled", startsAt: "2026-12-21T10:00:00.000Z", cancelledAt: null },
        // still in progress: not in the formula
        { status: "in_service", startsAt: "2026-12-21T11:00:00.000Z", cancelledAt: null },
      ],
    });

    expect(result).toMatchObject({
      completed: 2,
      noShows: 1,
      cancelledLate: 1,
      cancelledEarly: 1,
      cancelledUnknown: 1,
      percent: 25,
    });
  });

  it("treats a cancellation exactly at the free-window edge as early", () => {
    const result = summariseNoShowRate({
      ...RANGE,
      appointments: [
        {
          status: "cancelled",
          startsAt: "2026-12-21T08:00:00.000Z",
          cancelledAt: "2026-12-21T06:00:00.000Z",
        },
      ],
    });

    expect(result.cancelledEarly).toBe(1);
    expect(result.cancelledLate).toBe(0);
  });

  it("reports 100 % when the only outcome was a no-show", () => {
    const result = summariseNoShowRate({
      ...RANGE,
      appointments: [
        { status: "no_show", startsAt: "2026-12-21T05:00:00.000Z", cancelledAt: null },
      ],
    });

    expect(result.percent).toBe(100);
  });

  it("accepts a custom late-cancellation window", () => {
    const result = summariseNoShowRate({
      ...RANGE,
      lateCancelWindowMinutes: 30,
      appointments: [
        {
          status: "cancelled",
          startsAt: "2026-12-21T08:00:00.000Z",
          cancelledAt: "2026-12-21T06:00:00.000Z",
        },
      ],
    });

    expect(result.cancelledEarly).toBe(1);
    expect(result.windowMinutes).toBe(30);
  });
});

describe("summarisePeakHours", () => {
  it("is empty without appointments", () => {
    expect(summarisePeakHours({ ...RANGE, appointments: [] })).toEqual({
      rows: [],
      busiest: [],
      total: 0,
      maxCount: 0,
    });
  });

  it("groups by shop-local hour and orders the busiest slots", () => {
    const result = summarisePeakHours({
      ...RANGE,
      appointments: [
        // 10:00 and 10:45 IST
        { status: "completed", startsAt: "2026-12-21T04:30:00.000Z" },
        { status: "confirmed", startsAt: "2026-12-21T05:15:00.000Z" },
        // 09:15 IST
        { status: "checked_in", startsAt: "2026-12-21T03:45:00.000Z" },
        // 01:30 IST on the 22nd although still the 21st in UTC
        { status: "no_show", startsAt: "2026-12-21T20:00:00.000Z" },
        // not counted
        { status: "held", startsAt: "2026-12-21T06:00:00.000Z" },
        { status: "cancelled", startsAt: "2026-12-21T07:00:00.000Z" },
        { status: "expired", startsAt: "2026-12-21T08:00:00.000Z" },
        // outside the range
        { status: "completed", startsAt: "2026-12-24T04:30:00.000Z" },
      ],
    });

    expect(result.rows).toEqual([
      { hour: 1, count: 1 },
      { hour: 9, count: 1 },
      { hour: 10, count: 2 },
    ]);
    expect(result.busiest).toEqual([
      { hour: 10, count: 2 },
      { hour: 1, count: 1 },
      { hour: 9, count: 1 },
    ]);
    expect(result.total).toBe(4);
    expect(result.maxCount).toBe(2);
  });

  it("breaks a count tie by the earlier hour", () => {
    const result = summarisePeakHours({
      fromDay: "2026-12-21",
      toDay: "2026-12-21",
      timeZone: IST,
      appointments: [
        { status: "completed", startsAt: "2026-12-21T11:00:00.000Z" },
        { status: "completed", startsAt: "2026-12-21T05:00:00.000Z" },
      ],
    });

    expect(result.busiest.map((row) => row.hour)).toEqual([10, 16]);
  });
});
