import { beforeEach, describe, expect, it, vi } from "vitest";

const loyaltyData = vi.hoisted(() => ({
  countReferralsFor: vi.fn(),
  findReferralForReferredCustomer: vi.fn(),
  findVisitAppointment: vi.fn(),
  insertLoyaltyEntry: vi.fn(),
  insertReferral: vi.fn(),
  listAppointmentPaymentStatuses: vi.fn(),
  listCompletedAppointmentsMissingLoyalty: vi.fn(),
  listCompletedVisits: vi.fn(),
  listLoyaltyEntries: vi.fn(),
  listOpenReferrals: vi.fn(),
  markReferralExpired: vi.fn(),
  markReferralQualified: vi.fn(),
  markReferralRewarded: vi.fn(),
}));

vi.mock("@/lib/data/loyalty", () => loyaltyData);

const bookingData = vi.hoisted(() => ({
  SETTINGS_DEFAULTS: { timeZone: "Asia/Kolkata" },
  createCustomer: vi.fn(),
  findCustomerById: vi.fn(),
  findCustomerByMobile: vi.fn(),
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const outbox = vi.hoisted(() => ({ enqueueNotification: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outbox);

const automationMessage = vi.hoisted(() => ({
  recordAutomationEnqueueFailure: vi.fn(),
  resolveRuleMessage: vi.fn(),
}));

vi.mock("./automation-message", () => automationMessage);

const session = vi.hoisted(() => ({ requireSession: vi.fn() }));

vi.mock("@/lib/server/session", () => session);

import type { LoyaltyEntry } from "@/lib/domain/loyalty";
import { getMyLoyalty, recordCompletedVisit, scanVisitRewards, submitReferral } from "./loyalty";

const NOW = new Date("2026-12-20T10:00:00.000Z");
const APPOINTMENT_ID = "a0000000-0000-4000-8000-000000000101";
const CUSTOMER_ID = "c0000000-0000-4000-8000-000000000001";
const FRIEND_ID = "c0000000-0000-4000-8000-000000000002";
const REFERRAL_ID = "b1000000-0000-4000-8000-000000000001";
const ME = { id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" };

function entry(overrides: Partial<LoyaltyEntry> = {}): LoyaltyEntry {
  return {
    id: "e1",
    kind: "earn",
    points: 1,
    reason: "completed_visit",
    appointmentId: APPOINTMENT_ID,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function earns(count: number): LoyaltyEntry[] {
  return Array.from({ length: count }, (_, index) =>
    entry({
      id: `earn-${index + 1}`,
      appointmentId: `a0000000-0000-4000-8000-0000000001${String(index + 1).padStart(2, "0")}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, index)).toISOString(),
    }),
  );
}

function referral(overrides: Record<string, unknown> = {}) {
  return {
    id: REFERRAL_ID,
    referrerCustomerId: CUSTOMER_ID,
    referredCustomerId: FRIEND_ID,
    status: "pending",
    rewardPoints: 0,
    qualifiedAt: null,
    rewardedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function visit(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    customerId: FRIEND_ID,
    status: "completed",
    startsAt: "2026-12-15T05:00:00.000Z",
    completedAt: "2026-12-15T05:45:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.requireSession.mockResolvedValue({ status: "ok", data: { customer: ME } });
  bookingData.findCustomerById.mockResolvedValue({ status: "ok", data: ME });
  bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });
  bookingData.createCustomer.mockResolvedValue({ status: "ok", data: FRIEND_ID });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  loyaltyData.findVisitAppointment.mockResolvedValue({ status: "ok", data: visit() });
  loyaltyData.insertLoyaltyEntry.mockResolvedValue({
    status: "ok",
    data: { id: "e1", inserted: true },
  });
  loyaltyData.listLoyaltyEntries.mockResolvedValue({ status: "ok", data: [] });
  loyaltyData.findReferralForReferredCustomer.mockResolvedValue({ status: "ok", data: null });
  loyaltyData.insertReferral.mockResolvedValue({ status: "ok", data: "inserted" });
  loyaltyData.listCompletedVisits.mockResolvedValue({ status: "ok", data: [visit()] });
  loyaltyData.listAppointmentPaymentStatuses.mockResolvedValue({
    status: "ok",
    data: ["captured"],
  });
  loyaltyData.markReferralQualified.mockResolvedValue({ status: "ok", data: true });
  loyaltyData.markReferralRewarded.mockResolvedValue({ status: "ok", data: true });
  loyaltyData.markReferralExpired.mockResolvedValue({ status: "ok", data: true });
  loyaltyData.countReferralsFor.mockResolvedValue({
    status: "ok",
    data: { invited: 1, rewarded: 0 },
  });
  automationMessage.resolveRuleMessage.mockResolvedValue({
    status: "ok",
    data: { templateId: "t1", channel: "whatsapp" },
  });
  automationMessage.recordAutomationEnqueueFailure.mockResolvedValue(undefined);
  outbox.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "o1", inserted: true },
  });
});

describe("recordCompletedVisit (A20)", () => {
  it("appends one earn entry for a completed visit", async () => {
    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.earn).toBe("inserted");
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledWith({
      customerId: FRIEND_ID,
      appointmentId: APPOINTMENT_ID,
      kind: "earn",
      points: 1,
      reason: "completed_visit",
    });
  });

  it("never credits a cancelled or no-show appointment", async () => {
    loyaltyData.findVisitAppointment.mockResolvedValue({
      status: "ok",
      data: visit({ status: "cancelled" }),
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.earn).toBe("skipped");
    expect(loyaltyData.insertLoyaltyEntry).not.toHaveBeenCalled();
  });

  it("is idempotent: a replay inserts nothing and issues no second reward", async () => {
    loyaltyData.insertLoyaltyEntry.mockResolvedValue({
      status: "ok",
      data: { id: "e1", inserted: false },
    });
    loyaltyData.listLoyaltyEntries.mockResolvedValue({
      status: "ok",
      data: [...earns(10), entry({ id: "reward", kind: "redeem", points: -10 })],
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.earn).toBe("duplicate");
    expect(outcome.reward).toBe("none");
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledTimes(1);
    expect(outbox.enqueueNotification).not.toHaveBeenCalled();
  });

  it("issues the reward on the 10th visit and enqueues A20", async () => {
    loyaltyData.listLoyaltyEntries.mockResolvedValue({ status: "ok", data: earns(10) });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.reward).toBe("issued");
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "redeem", points: -10, reason: "reward_10_visits" }),
    );
    expect(outbox.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: expect.stringContaining("a20_loyalty:"),
        messageKind: "utility",
        payload: expect.objectContaining({ stamp_count: "10" }),
      }),
    );
  });

  it("repairs a missing reward on a later pass without a second one", async () => {
    loyaltyData.insertLoyaltyEntry
      .mockResolvedValueOnce({ status: "ok", data: { id: "e1", inserted: false } })
      .mockResolvedValueOnce({ status: "ok", data: { id: "r1", inserted: true } });
    loyaltyData.listLoyaltyEntries.mockResolvedValue({ status: "ok", data: earns(10) });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.reward).toBe("issued");
  });
});

describe("referrals (A21)", () => {
  it("blocks referring your own number", async () => {
    const result = await submitReferral("token", { friendMobile: "9876543210" }, NOW);

    expect(result).toMatchObject({
      status: "error",
      error: { code: "SELF_REFERRAL", status: 400 },
    });
    expect(loyaltyData.insertReferral).not.toHaveBeenCalled();
  });

  it("answers a duplicate referral like a fresh one (no enumeration)", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: FRIEND_ID, fullName: "Friend" },
    });
    loyaltyData.insertReferral.mockResolvedValue({ status: "ok", data: "duplicate" });

    const result = await submitReferral("token", { friendMobile: "9123456780" }, NOW);

    expect(result).toEqual({ status: "ok", data: { submitted: true } });
  });

  it("creates the friend's customer row once when the number is new", async () => {
    await submitReferral("token", { friendMobile: "9123456780" }, NOW);

    expect(bookingData.createCustomer).toHaveBeenCalledWith({
      fullName: "Referred friend",
      mobile: "+919123456780",
    });
    expect(loyaltyData.insertReferral).toHaveBeenCalledWith({
      referrerCustomerId: CUSTOMER_ID,
      referredCustomerId: FRIEND_ID,
    });
  });

  it("credits both customers once on the friend's first paid visit", async () => {
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral(),
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.referral).toBe("credited");
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: FRIEND_ID, kind: "adjust", points: 5 }),
    );
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER_ID, kind: "adjust", points: 5 }),
    );
    expect(loyaltyData.markReferralRewarded).toHaveBeenCalledTimes(1);
    expect(outbox.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ messageKind: "marketing" }),
    );
  });

  it("does not credit an unpaid visit", async () => {
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral(),
    });
    loyaltyData.listAppointmentPaymentStatuses.mockResolvedValue({
      status: "ok",
      data: ["created"],
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.referral).toBe("none");
    expect(loyaltyData.markReferralRewarded).not.toHaveBeenCalled();
  });

  it("does not credit a referral made after the friend's visit", async () => {
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral({ createdAt: "2026-12-16T00:00:00.000Z" }),
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.referral).toBe("none");
    expect(loyaltyData.markReferralQualified).not.toHaveBeenCalled();
  });

  it("is idempotent once the referral was rewarded", async () => {
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral({ status: "rewarded" }),
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.referral).toBe("duplicate");
    expect(loyaltyData.insertLoyaltyEntry).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "adjust" }),
    );
  });

  it("finishes a qualified referral whose credits were lost", async () => {
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral({ status: "qualified", qualifiedAt: "2026-12-15T06:00:00.000Z" }),
    });

    const outcome = await recordCompletedVisit(APPOINTMENT_ID, NOW);

    expect(outcome.referral).toBe("credited");
    expect(loyaltyData.insertLoyaltyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "adjust" }),
    );
  });
});

describe("getMyLoyalty", () => {
  it("returns the server summary and the referral counts", async () => {
    loyaltyData.listLoyaltyEntries.mockResolvedValue({ status: "ok", data: earns(3) });

    const result = await getMyLoyalty("token", NOW);

    expect(result).toMatchObject({
      status: "ok",
      data: {
        stamps: 3,
        stampsRequired: 10,
        lifetimeVisits: 3,
        referral: { invited: 1, rewarded: 0, joinedByReferral: false },
      },
    });
  });

  it("rejects a bad session", async () => {
    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Sign in again.", status: 401 },
    });

    const result = await getMyLoyalty("bad", NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "SESSION_INVALID" } });
  });
});

describe("scanVisitRewards", () => {
  it("repairs missing stamps and credits open referrals", async () => {
    loyaltyData.listCompletedAppointmentsMissingLoyalty.mockResolvedValue({
      status: "ok",
      data: [visit()],
    });
    loyaltyData.listOpenReferrals.mockResolvedValue({
      status: "ok",
      data: [referral()],
    });
    loyaltyData.findReferralForReferredCustomer.mockResolvedValue({
      status: "ok",
      data: referral(),
    });

    const result = await scanVisitRewards({ now: NOW, batchSize: 10 });

    expect(result).toMatchObject({
      status: "ok",
      data: { scannedVisits: 1, earned: 1, scannedReferrals: 1, referralsCredited: 1 },
    });
  });

  it("reports an unavailable sweep when the visit list cannot be read", async () => {
    loyaltyData.listCompletedAppointmentsMissingLoyalty.mockResolvedValue({ status: "error" });

    const result = await scanVisitRewards({ now: NOW, batchSize: 10 });

    expect(result).toMatchObject({
      status: "error",
      error: { code: "AUTOMATION_UNAVAILABLE", status: 503 },
    });
  });
});
