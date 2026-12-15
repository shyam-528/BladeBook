import { describe, expect, it } from "vitest";
import {
  countUpcomingBookings,
  decideDeposit,
  NO_DEPOSIT,
  type DepositPolicySettings,
  type UpcomingAppointment,
} from "./policies";

const NOW = new Date("2026-12-14T00:00:00.000Z");
const DAY_MS = 86_400_000;

const SETTINGS: DepositPolicySettings = {
  depositAfterNoShows: 2,
  noShowWindowDays: 90,
  depositPaise: 10000,
};

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString();
}

describe("decideDeposit", () => {
  it("requires no deposit with zero no-shows", () => {
    expect(decideDeposit([], SETTINGS, NOW)).toEqual({
      depositRequired: false,
      depositPaise: 0,
      noShowsInWindow: 0,
    });
  });

  it("requires no deposit after one no-show", () => {
    const decision = decideDeposit([daysAgo(10)], SETTINGS, NOW);

    expect(decision.depositRequired).toBe(false);
    expect(decision.depositPaise).toBe(0);
    expect(decision.noShowsInWindow).toBe(1);
  });

  it("requires the deposit on the second no-show", () => {
    const decision = decideDeposit([daysAgo(10), daysAgo(45)], SETTINGS, NOW);

    expect(decision).toEqual({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });
  });

  it("stays required with three no-shows", () => {
    const decision = decideDeposit([daysAgo(1), daysAgo(30), daysAgo(89)], SETTINGS, NOW);

    expect(decision.depositRequired).toBe(true);
    expect(decision.noShowsInWindow).toBe(3);
  });

  it("counts a no-show exactly on the window edge and ignores one a second older", () => {
    const onEdge = decideDeposit([daysAgo(90), daysAgo(90)], SETTINGS, NOW);
    const justOutside = decideDeposit(
      [new Date(NOW.getTime() - 90 * DAY_MS - 1000).toISOString(), daysAgo(10)],
      SETTINGS,
      NOW,
    );

    expect(onEdge.noShowsInWindow).toBe(2);
    expect(onEdge.depositRequired).toBe(true);
    expect(justOutside.noShowsInWindow).toBe(1);
    expect(justOutside.depositRequired).toBe(false);
  });

  it("ignores no-shows older than the window", () => {
    const decision = decideDeposit([daysAgo(91), daysAgo(200)], SETTINGS, NOW);

    expect(decision.noShowsInWindow).toBe(0);
    expect(decision.depositRequired).toBe(false);
  });

  it("ignores future timestamps and malformed values", () => {
    const decision = decideDeposit(
      [daysAgo(-1), "not-a-date", "", new Date(NaN), daysAgo(5)],
      SETTINGS,
      NOW,
    );

    expect(decision.noShowsInWindow).toBe(1);
  });

  it("accepts Date objects as well as ISO strings", () => {
    const decision = decideDeposit(
      [new Date(NOW.getTime() - 5 * DAY_MS), new Date(NOW.getTime() - 50 * DAY_MS)],
      SETTINGS,
      NOW,
    );

    expect(decision.depositRequired).toBe(true);
  });

  it("honours a different threshold", () => {
    const settings = { ...SETTINGS, depositAfterNoShows: 3 };

    expect(decideDeposit([daysAgo(1), daysAgo(2)], settings, NOW).depositRequired).toBe(false);
    expect(decideDeposit([daysAgo(1), daysAgo(2), daysAgo(3)], settings, NOW).depositRequired).toBe(
      true,
    );
  });

  it("honours a different window", () => {
    const settings = { ...SETTINGS, noShowWindowDays: 30 };

    expect(decideDeposit([daysAgo(40), daysAgo(50)], settings, NOW).depositRequired).toBe(false);
    expect(decideDeposit([daysAgo(1), daysAgo(29)], settings, NOW).depositRequired).toBe(true);
  });

  it("returns the configured amount and never a negative one", () => {
    expect(
      decideDeposit([daysAgo(1), daysAgo(2)], { ...SETTINGS, depositPaise: 50000 }, NOW)
        .depositPaise,
    ).toBe(50000);
    expect(
      decideDeposit([daysAgo(1), daysAgo(2)], { ...SETTINGS, depositPaise: -1 }, NOW).depositPaise,
    ).toBe(0);
  });

  it("clamps a misconfigured zero threshold to one", () => {
    const decision = decideDeposit([], { ...SETTINGS, depositAfterNoShows: 0 }, NOW);

    expect(decision.depositRequired).toBe(false);
  });

  it("answers no deposit for an invalid now", () => {
    expect(decideDeposit([daysAgo(1)], SETTINGS, new Date(NaN))).toEqual(NO_DEPOSIT);
  });
});

describe("countUpcomingBookings", () => {
  function upcoming(overrides: Partial<UpcomingAppointment> = {}): UpcomingAppointment {
    return {
      id: "appointment-1",
      status: "confirmed",
      startsAt: new Date(NOW.getTime() + DAY_MS).toISOString(),
      holdExpiresAt: null,
      ...overrides,
    };
  }

  it("counts nothing for an empty list", () => {
    expect(countUpcomingBookings([], NOW)).toBe(0);
  });

  it("counts confirmed, checked-in and in-service appointments", () => {
    expect(
      countUpcomingBookings(
        [
          upcoming(),
          upcoming({ id: "2", status: "checked_in" }),
          upcoming({ id: "3", status: "in_service" }),
        ],
        NOW,
      ),
    ).toBe(3);
  });

  it("counts a live hold but not an expired one", () => {
    const live = upcoming({
      id: "live",
      status: "held",
      holdExpiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    const expired = upcoming({
      id: "expired",
      status: "held",
      holdExpiresAt: new Date(NOW.getTime() - 1).toISOString(),
    });
    const noExpiry = upcoming({ id: "no-expiry", status: "held", holdExpiresAt: null });

    expect(countUpcomingBookings([live, expired, noExpiry], NOW)).toBe(2);
  });

  it("does not count appointments that already started", () => {
    const past = upcoming({ startsAt: new Date(NOW.getTime() - 1).toISOString() });
    const onEdge = upcoming({ id: "edge", startsAt: NOW.toISOString() });

    expect(countUpcomingBookings([past, onEdge], NOW)).toBe(1);
  });

  it("does not count cancelled, completed or no-show appointments", () => {
    const rows = [
      upcoming({ id: "cancelled", status: "cancelled" }),
      upcoming({ id: "completed", status: "completed" }),
      upcoming({ id: "no-show", status: "no_show" }),
      upcoming({ id: "expired", status: "expired" }),
    ];

    expect(countUpcomingBookings(rows, NOW)).toBe(0);
  });

  it("excludes the appointment being confirmed", () => {
    const rows = [upcoming({ id: "current" }), upcoming({ id: "other" })];

    expect(countUpcomingBookings(rows, NOW, "current")).toBe(1);
  });

  it("ignores malformed rows and an invalid now", () => {
    expect(countUpcomingBookings([upcoming({ startsAt: "not-a-date" })], NOW)).toBe(0);
    expect(countUpcomingBookings([upcoming()], new Date(NaN))).toBe(0);
  });
});
