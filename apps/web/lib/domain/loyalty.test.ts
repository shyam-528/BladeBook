import { describe, expect, it } from "vitest";

import {
  countEntries,
  isPaidVisit,
  LOYALTY_STAMPS_PER_REWARD,
  rewardVisitAppointmentId,
  summariseLoyalty,
  type LoyaltyEntry,
} from "./loyalty";

function entry(overrides: Partial<LoyaltyEntry> = {}): LoyaltyEntry {
  return {
    id: "e1",
    kind: "earn",
    points: 1,
    reason: null,
    appointmentId: "a1",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function earns(count: number): LoyaltyEntry[] {
  return Array.from({ length: count }, (_, index) =>
    entry({
      id: `earn-${index + 1}`,
      appointmentId: `appt-${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, index)).toISOString(),
    }),
  );
}

describe("summariseLoyalty", () => {
  it("starts empty", () => {
    expect(summariseLoyalty([])).toEqual({
      balance: 0,
      stamps: 0,
      stampsRequired: LOYALTY_STAMPS_PER_REWARD,
      lifetimeVisits: 0,
      rewardsEarned: 0,
      recent: [],
    });
  });

  it("counts stamps and visits from earn entries", () => {
    const summary = summariseLoyalty(earns(3));

    expect(summary.stamps).toBe(3);
    expect(summary.lifetimeVisits).toBe(3);
    expect(summary.balance).toBe(3);
  });

  it("resets stamps after a reward but keeps the lifetime count", () => {
    const summary = summariseLoyalty([
      ...earns(10),
      entry({ id: "reward", kind: "redeem", points: -10, appointmentId: "appt-10" }),
    ]);

    expect(summary.stamps).toBe(0);
    expect(summary.lifetimeVisits).toBe(10);
    expect(summary.rewardsEarned).toBe(1);
    expect(summary.balance).toBe(0);
  });

  it("does not let referral bonus points count as stamps", () => {
    const summary = summariseLoyalty([
      ...earns(2),
      entry({ id: "bonus", kind: "adjust", points: 5, appointmentId: "appt-2" }),
    ]);

    expect(summary.stamps).toBe(2);
    expect(summary.balance).toBe(7);
  });

  it("keeps the newest entries first and bounds them", () => {
    const summary = summariseLoyalty(earns(4), 2);

    expect(summary.recent.map((row) => row.id)).toEqual(["earn-4", "earn-3"]);
  });
});

describe("rewardVisitAppointmentId", () => {
  it("is null before the 10th visit", () => {
    expect(rewardVisitAppointmentId(earns(9))).toBeNull();
  });

  it("names the 10th visit's appointment", () => {
    expect(rewardVisitAppointmentId(earns(10))).toBe("appt-10");
  });

  it("moves to the 20th visit after one reward", () => {
    expect(
      rewardVisitAppointmentId([
        ...earns(20),
        entry({ id: "reward", kind: "redeem", points: -10, appointmentId: "appt-10" }),
      ]),
    ).toBe("appt-20");
  });

  it("is null when the reward for that visit already exists", () => {
    expect(
      rewardVisitAppointmentId([
        ...earns(10),
        entry({ id: "reward", kind: "redeem", points: -10, appointmentId: "appt-10" }),
      ]),
    ).toBeNull();
  });

  it("ignores adjustment entries", () => {
    expect(
      rewardVisitAppointmentId([
        ...earns(10),
        entry({ id: "bonus", kind: "adjust", points: 5, appointmentId: null }),
      ]),
    ).toBe("appt-10");
  });
});

describe("countEntries", () => {
  it("counts one kind only", () => {
    expect(countEntries([...earns(2), entry({ kind: "adjust", points: 5 })], "earn")).toBe(2);
  });
});

describe("isPaidVisit", () => {
  it("is true for a completed pay-at-shop visit with no payment row", () => {
    expect(isPaidVisit({ status: "completed", paymentStatuses: [] })).toBe(true);
  });

  it("is true when the online payment was captured", () => {
    expect(isPaidVisit({ status: "completed", paymentStatuses: ["captured"] })).toBe(true);
    expect(isPaidVisit({ status: "completed", paymentStatuses: ["partially_refunded"] })).toBe(
      true,
    );
  });

  it("is false when the payment never arrived", () => {
    expect(isPaidVisit({ status: "completed", paymentStatuses: ["failed"] })).toBe(false);
    expect(isPaidVisit({ status: "completed", paymentStatuses: ["created"] })).toBe(false);
    expect(isPaidVisit({ status: "completed", paymentStatuses: ["refunded"] })).toBe(false);
  });

  it("is false for a visit that did not happen", () => {
    expect(isPaidVisit({ status: "cancelled", paymentStatuses: ["captured"] })).toBe(false);
    expect(isPaidVisit({ status: "no_show", paymentStatuses: [] })).toBe(false);
    expect(isPaidVisit({ status: "confirmed", paymentStatuses: [] })).toBe(false);
  });
});
