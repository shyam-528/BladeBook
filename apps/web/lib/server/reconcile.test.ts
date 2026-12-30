import { beforeEach, describe, expect, it, vi } from "vitest";

const bookingData = vi.hoisted(() => ({
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
  findLatestAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const paymentData = vi.hoisted(() => ({
  listPaymentsForReconciliation: vi.fn(),
  listRefundsForReconciliation: vi.fn(),
}));

vi.mock("@/lib/data/payments", () => paymentData);

const outboxData = vi.hoisted(() => ({ findAutomationRuleByCode: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outboxData);

const providerSelection = vi.hoisted(() => ({ selectPaymentProvider: vi.fn() }));

vi.mock("@/lib/integrations/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/integrations/payments")>();

  return { ...actual, selectPaymentProvider: providerSelection.selectPaymentProvider };
});

import type { PaymentRecord } from "@/lib/data/payments";
import { reconcilePayments } from "@/lib/domain/reconcile";
import { FakePaymentProvider } from "@/lib/integrations/payments/fake";
import { PaymentProviderError, type PaymentProvider } from "@/lib/integrations/payments/types";
import { RECONCILE_AUDIT_ACTION, runPaymentReconciliation } from "./reconcile";

const NOW = new Date("2026-12-16T02:00:00.000Z");
const DAY = "2026-12-15";
const PAYMENT_ID = "11111111-1111-4111-8111-111111111111";

function storedReport() {
  return reconcilePayments({
    day: DAY,
    timeZone: "Asia/Kolkata",
    provider: "fake",
    generatedAt: "2026-12-16T01:00:00.000Z",
    providerPayments: [],
    providerRefunds: [],
    localPayments: [],
    localRefunds: [],
  });
}

function localPayment(overrides: Partial<PaymentRecord> = {}): PaymentRecord {
  return {
    id: PAYMENT_ID,
    appointmentId: null,
    customerId: null,
    provider: "fake",
    providerOrderId: null,
    providerLinkId: "fake_plink_1",
    providerLinkUrl: "https://fake-payments.invalid/pay/fake_plink_1",
    providerStatus: "captured",
    providerPaymentId: "fake_pay_1",
    amountPaise: 10000,
    currency: "INR",
    status: "captured",
    method: null,
    purpose: "deposit",
    idempotencyKey: "booking:1:deposit",
    notes: {},
    capturedAt: "2026-12-15T05:00:00.000Z",
    failedAt: null,
    createdAt: "2026-12-15T05:00:00.000Z",
    updatedAt: "2026-12-15T05:00:00.000Z",
    ...overrides,
  };
}

/** A fake provider with one captured payment on the reconciled day. */
async function seededProvider(): Promise<{
  fake: FakePaymentProvider;
  paymentId: string;
  linkId: string;
}> {
  const fake = new FakePaymentProvider({ now: new Date("2026-12-15T05:00:00.000Z") });
  const link = await fake.createPaymentLink({
    amountPaise: 10000,
    purpose: "deposit",
    idempotencyKey: "booking:1:deposit",
    description: "Deposit",
  });
  const paymentId = fake.markPaymentLinkPaid(link.providerLinkId);

  return { fake, paymentId, linkId: link.providerLinkId };
}

beforeEach(() => {
  vi.clearAllMocks();

  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  bookingData.findLatestAuditLog.mockResolvedValue({ status: "ok", data: null });

  paymentData.listPaymentsForReconciliation.mockResolvedValue({ status: "ok", data: [] });
  paymentData.listRefundsForReconciliation.mockResolvedValue({ status: "ok", data: [] });

  outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

  providerSelection.selectPaymentProvider.mockReturnValue(new FakePaymentProvider());
});

describe("runPaymentReconciliation", () => {
  it("reconciles yesterday, stores one audit report and returns it", async () => {
    const { fake, paymentId, linkId } = await seededProvider();

    providerSelection.selectPaymentProvider.mockReturnValue(fake);
    paymentData.listPaymentsForReconciliation.mockResolvedValue({
      status: "ok",
      data: [
        localPayment({ providerPaymentId: paymentId, providerLinkId: linkId }),
        localPayment({
          id: "desk-receipt",
          provider: "desk",
          providerPaymentId: null,
          providerLinkId: null,
        }),
      ],
    });

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.replayed).toBe(false);
    expect(result.data.report.day).toBe(DAY);
    expect(result.data.report.balanced).toBe(true);
    expect(result.data.alert).toBe("not_needed");
    expect(bookingData.insertAuditLog).toHaveBeenCalledTimes(1);
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: RECONCILE_AUDIT_ACTION,
        entityTable: "payments",
        entityId: DAY,
        actorRole: "job_runner",
        after: expect.objectContaining({ day: DAY, balanced: true }),
      }),
    );
    expect(paymentData.listPaymentsForReconciliation).toHaveBeenCalledWith(
      expect.objectContaining({
        fromIso: "2026-12-14T18:30:00.000Z",
        toIso: "2026-12-15T18:30:00.000Z",
        providerPaymentIds: [paymentId],
      }),
    );
    expect(outboxData.findAutomationRuleByCode).not.toHaveBeenCalled();
  });

  it("replays the stored report for the day without a second audit row", async () => {
    const stored = storedReport();

    bookingData.findLatestAuditLog.mockResolvedValue({
      status: "ok",
      data: { id: 1, action: RECONCILE_AUDIT_ACTION, entityId: DAY, after: stored },
    });

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.replayed).toBe(true);
    expect(result.data.report).toEqual(stored);
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
    expect(providerSelection.selectPaymentProvider).not.toHaveBeenCalled();
    expect(paymentData.listPaymentsForReconciliation).not.toHaveBeenCalled();
  });

  it("recomputes when the stored audit row is not a report", async () => {
    bookingData.findLatestAuditLog.mockResolvedValue({
      status: "ok",
      data: { id: 2, action: RECONCILE_AUDIT_ACTION, entityId: DAY, after: { day: DAY } },
    });

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result.status).toBe("ok");
    expect(bookingData.insertAuditLog).toHaveBeenCalledTimes(1);
  });

  it("refresh bypasses the stored report and appends a new one", async () => {
    bookingData.findLatestAuditLog.mockResolvedValue({
      status: "ok",
      data: { id: 1, action: RECONCILE_AUDIT_ACTION, entityId: DAY, after: storedReport() },
    });

    const result = await runPaymentReconciliation({ now: NOW, refresh: true });

    expect(result.status).toBe("ok");
    expect(bookingData.findLatestAuditLog).not.toHaveBeenCalled();
    expect(bookingData.insertAuditLog).toHaveBeenCalledTimes(1);
  });

  it("accepts an explicit day in the shop's calendar", async () => {
    const result = await runPaymentReconciliation({ now: NOW, day: "2026-12-10" });

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.report.day).toBe("2026-12-10");
    }

    expect(paymentData.listPaymentsForReconciliation).toHaveBeenCalledWith(
      expect.objectContaining({
        fromIso: "2026-12-09T18:30:00.000Z",
        toIso: "2026-12-10T18:30:00.000Z",
      }),
    );
  });

  it("rejects an impossible day", async () => {
    const result = await runPaymentReconciliation({ now: NOW, day: "2026-02-30" });

    expect(result).toMatchObject({
      status: "error",
      error: { code: "VALIDATION_ERROR", status: 400 },
    });
    expect(providerSelection.selectPaymentProvider).not.toHaveBeenCalled();
  });

  it("reports the provider as unavailable instead of crashing, and stores nothing", async () => {
    const failing = {
      name: "fake",
      listPaymentsForDay: async () => {
        throw new PaymentProviderError("network_error", "Could not reach the provider", {
          retryable: true,
        });
      },
      listRefundsForDay: async () => [],
    } as unknown as PaymentProvider;

    providerSelection.selectPaymentProvider.mockReturnValue(failing);

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result).toMatchObject({
      status: "error",
      error: {
        code: "PAYMENT_UNAVAILABLE",
        status: 503,
        details: { day: DAY, providerAvailable: false, reason: "network_error" },
      },
    });
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("fails closed when no provider is configured", async () => {
    providerSelection.selectPaymentProvider.mockImplementation(() => {
      throw new Error("not configured");
    });

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result).toMatchObject({ status: "error", error: { code: "PAYMENT_UNAVAILABLE" } });
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("reports a database read failure as an internal error", async () => {
    paymentData.listPaymentsForReconciliation.mockResolvedValue({ status: "error" });

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result).toMatchObject({ status: "error", error: { code: "INTERNAL_ERROR" } });
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("checks A26 only when the day does not balance, and never queues without it", async () => {
    // Nothing local, one provider payment: unbalanced.
    const { fake } = await seededProvider();

    providerSelection.selectPaymentProvider.mockReturnValue(fake);

    const result = await runPaymentReconciliation({ now: NOW });

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.report.balanced).toBe(false);
      expect(result.data.alert).toBe("not_configured");
    }

    expect(outboxData.findAutomationRuleByCode).toHaveBeenCalledWith("a26_system_watch");
  });
});
