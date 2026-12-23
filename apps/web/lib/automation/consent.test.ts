import { describe, expect, it } from "vitest";
import {
  MARKETING_MESSAGES_PER_MONTH,
  decideMessagePolicy,
  isQuietHours,
  marketingSendsThisMonth,
  nextAllowedTime,
} from "./consent";

const KOLKATA = "Asia/Kolkata";

/** 2026-12-16 wall times in Asia/Kolkata (UTC+05:30). */
const at = (hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, 16, hour, minute) - 5.5 * 3_600_000);

const BOOKING = [{ type: "booking_messages", granted: true }];
const MARKETING = [{ type: "marketing_messages", granted: true }];

describe("isQuietHours", () => {
  it("is quiet from 9 PM to 9 AM shop time", () => {
    expect(isQuietHours(at(20, 59), KOLKATA)).toBe(false);
    expect(isQuietHours(at(21, 0), KOLKATA)).toBe(true);
    expect(isQuietHours(at(23, 30), KOLKATA)).toBe(true);
    expect(isQuietHours(at(0, 0), KOLKATA)).toBe(true);
    expect(isQuietHours(at(8, 59), KOLKATA)).toBe(true);
    expect(isQuietHours(at(9, 0), KOLKATA)).toBe(false);
  });
});

describe("nextAllowedTime", () => {
  it("moves an evening send to 9 AM the next day", () => {
    expect(nextAllowedTime(at(22, 0), KOLKATA).toISOString()).toBe(
      new Date(at(9, 0).getTime() + 86_400_000).toISOString(),
    );
  });

  it("moves an early-morning send to 9 AM the same day", () => {
    expect(nextAllowedTime(at(3, 0), KOLKATA).toISOString()).toBe(at(9, 0).toISOString());
  });

  it("leaves an allowed time alone", () => {
    expect(nextAllowedTime(at(12, 0), KOLKATA).toISOString()).toBe(at(12, 0).toISOString());
  });
});

describe("marketingSendsThisMonth", () => {
  it("counts only sends in the same shop-local month", () => {
    const now = new Date("2026-12-16T10:00:00.000Z");

    expect(
      marketingSendsThisMonth(
        [
          "2026-12-01T00:00:00.000Z",
          "2026-12-15T10:00:00.000Z",
          "2026-11-30T20:00:00.000Z", // 1 Dec 01:30 in Kolkata: December locally
          "2026-11-10T00:00:00.000Z",
        ],
        now,
        KOLKATA,
      ),
    ).toBe(3);
  });

  it("counts nothing for an invalid clock", () => {
    expect(
      marketingSendsThisMonth(["2026-12-01T00:00:00.000Z"], new Date(Number.NaN), KOLKATA),
    ).toBe(0);
  });
});

describe("decideMessagePolicy", () => {
  const base = {
    now: at(12, 0),
    timeZone: KOLKATA,
    marketingSentAt: [] as string[],
  };

  it("requires the booking consent for utility messages", () => {
    expect(decideMessagePolicy({ ...base, messageKind: "utility", consents: [] })).toEqual({
      status: "blocked",
      reason: "booking_consent_missing",
    });

    expect(decideMessagePolicy({ ...base, messageKind: "utility", consents: BOOKING })).toEqual({
      status: "send",
    });
  });

  it("requires the separate marketing consent", () => {
    expect(decideMessagePolicy({ ...base, messageKind: "marketing", consents: BOOKING })).toEqual({
      status: "blocked",
      reason: "marketing_consent_missing",
    });
  });

  it("defers marketing in quiet hours", () => {
    expect(
      decideMessagePolicy({
        ...base,
        now: at(22, 0),
        messageKind: "marketing",
        consents: MARKETING,
      }),
    ).toEqual({ status: "quiet_hours" });
  });

  it("caps marketing at two per customer per month", () => {
    expect(
      decideMessagePolicy({
        ...base,
        messageKind: "marketing",
        consents: MARKETING,
        marketingSentAt: ["2026-12-02T10:00:00.000Z"],
      }),
    ).toEqual({ status: "send" });

    expect(
      decideMessagePolicy({
        ...base,
        messageKind: "marketing",
        consents: MARKETING,
        marketingSentAt: ["2026-12-02T10:00:00.000Z", "2026-12-10T10:00:00.000Z"],
      }),
    ).toEqual({ status: "blocked", reason: "marketing_cap_reached" });

    expect(MARKETING_MESSAGES_PER_MONTH).toBe(2);
  });

  it("ignores a revoked consent", () => {
    expect(
      decideMessagePolicy({
        ...base,
        messageKind: "marketing",
        consents: [{ type: "marketing_messages", granted: false }],
      }),
    ).toEqual({ status: "blocked", reason: "marketing_consent_missing" });
  });

  it("blocks marketing after a WhatsApp STOP but keeps booking messages", () => {
    // What the STOP handler writes: marketing revoked, booking untouched.
    const afterStop = [
      { type: "booking_messages", granted: true },
      { type: "marketing_messages", granted: false },
    ];

    expect(decideMessagePolicy({ ...base, messageKind: "marketing", consents: afterStop })).toEqual(
      { status: "blocked", reason: "marketing_consent_missing" },
    );

    expect(decideMessagePolicy({ ...base, messageKind: "utility", consents: afterStop })).toEqual({
      status: "send",
    });
  });
});
