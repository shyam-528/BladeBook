import { describe, expect, it } from "vitest";
import {
  dayWindowUtc,
  isDayKey,
  nextDayKey,
  reconcilePayments,
  type LocalPaymentLine,
  type LocalRefundLine,
  type ProviderPaymentLine,
  type ProviderRefundLine,
  type ReconcileInput,
  type ReconciliationReport,
} from "./reconcile";

const PAYMENT_ID = "11111111-1111-4111-8111-111111111111";
const REFUND_ID = "22222222-2222-4222-8222-222222222222";

function providerPayment(overrides: Partial<ProviderPaymentLine> = {}): ProviderPaymentLine {
  return {
    providerPaymentId: "pay_1",
    amountPaise: 10000,
    amountRefundedPaise: 0,
    status: "captured",
    createdAt: "2026-12-15T05:00:00.000Z",
    orderId: null,
    linkId: null,
    ...overrides,
  };
}

function localPayment(overrides: Partial<LocalPaymentLine> = {}): LocalPaymentLine {
  return {
    id: PAYMENT_ID,
    providerPaymentId: "pay_1",
    providerOrderId: null,
    providerLinkId: "plink_1",
    amountPaise: 10000,
    status: "captured",
    createdAt: "2026-12-15T05:00:00.000Z",
    ...overrides,
  };
}

function providerRefund(overrides: Partial<ProviderRefundLine> = {}): ProviderRefundLine {
  return {
    providerRefundId: "rfnd_1",
    providerPaymentId: "pay_1",
    amountPaise: 4000,
    status: "processed",
    createdAt: "2026-12-15T06:00:00.000Z",
    ...overrides,
  };
}

function localRefund(overrides: Partial<LocalRefundLine> = {}): LocalRefundLine {
  return {
    id: REFUND_ID,
    paymentId: PAYMENT_ID,
    providerRefundId: "rfnd_1",
    amountPaise: 4000,
    status: "processed",
    createdAt: "2026-12-15T06:00:00.000Z",
    ...overrides,
  };
}

function reconcile(overrides: Partial<ReconcileInput> = {}): ReconciliationReport {
  return reconcilePayments({
    day: "2026-12-15",
    timeZone: "Asia/Kolkata",
    provider: "fake",
    generatedAt: "2026-12-16T02:00:00.000Z",
    providerPayments: [],
    providerRefunds: [],
    localPayments: [],
    localRefunds: [],
    ...overrides,
  });
}

describe("dayWindowUtc", () => {
  it("turns a shop day into the UTC [from, to) window", () => {
    // Asia/Kolkata is UTC+5:30, so 15 Dec starts at 18:30 UTC on the 14th.
    const window = dayWindowUtc("2026-12-15", "Asia/Kolkata");

    expect(window?.from.toISOString()).toBe("2026-12-14T18:30:00.000Z");
    expect(window?.to.toISOString()).toBe("2026-12-15T18:30:00.000Z");
    expect(window?.to.getTime()).toBe((window?.from.getTime() ?? 0) + 24 * 3_600_000);
  });

  it("uses the zone's offset, not a fixed one", () => {
    // London is UTC in winter and UTC+1 in summer.
    expect(dayWindowUtc("2026-01-15", "Europe/London")?.from.toISOString()).toBe(
      "2026-01-15T00:00:00.000Z",
    );
    expect(dayWindowUtc("2026-07-15", "Europe/London")?.from.toISOString()).toBe(
      "2026-07-14T23:00:00.000Z",
    );
  });

  it("rejects an impossible day or an unknown zone", () => {
    expect(dayWindowUtc("2026-02-30", "Asia/Kolkata")).toBeNull();
    expect(dayWindowUtc("not-a-day", "Asia/Kolkata")).toBeNull();
    expect(dayWindowUtc("2026-12-15", "Not/AZone")).toBeNull();
  });

  it("validates and advances day keys", () => {
    expect(isDayKey("2026-12-15")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("15-12-2026")).toBe(false);
    expect(nextDayKey("2026-12-31")).toBe("2027-01-01");
    expect(nextDayKey("2026-02-28")).toBe("2026-03-01");
    expect(nextDayKey("bad")).toBeNull();
  });
});

describe("reconcilePayments: payments", () => {
  it("matches a captured payment", () => {
    const report = reconcile({
      providerPayments: [providerPayment()],
      localPayments: [localPayment()],
    });

    expect(report.balanced).toBe(true);
    expect(report.counts.paymentsMatched).toBe(1);
    expect(report.payments[0]).toMatchObject({
      kind: "matched",
      providerPaymentId: "pay_1",
      localPaymentId: PAYMENT_ID,
      providerAmountPaise: 10000,
      localAmountPaise: 10000,
      proposedAction: "none",
      differences: [],
    });
    expect(report.totals).toEqual({
      providerCapturedPaise: 10000,
      localCapturedPaise: 10000,
      providerRefundedPaise: 0,
      localRefundedPaise: 0,
    });
  });

  it("matches a partially refunded payment with its processed refund", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ amountRefundedPaise: 4000 })],
      localPayments: [localPayment({ status: "partially_refunded" })],
      providerRefunds: [providerRefund()],
      localRefunds: [localRefund()],
    });

    expect(report.balanced).toBe(true);
    expect(report.counts.paymentsMatched).toBe(1);
    expect(report.counts.refundsMatched).toBe(1);
    expect(report.totals.providerRefundedPaise).toBe(4000);
    expect(report.totals.localRefundedPaise).toBe(4000);
  });

  it("matches by order id when the payment id is not stored yet", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ status: "authorized", orderId: "order_1" })],
      localPayments: [
        localPayment({ providerPaymentId: null, providerOrderId: "order_1", status: "pending" }),
      ],
    });

    expect(report.balanced).toBe(true);
    expect(report.payments[0]?.kind).toBe("matched");
  });

  it("reports an amount mismatch and proposes a review, never a fix", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ amountPaise: 9000 })],
      localPayments: [localPayment({ amountPaise: 10000 })],
    });

    expect(report.balanced).toBe(false);
    expect(report.counts.paymentAmountMismatch).toBe(1);
    expect(report.payments[0]).toMatchObject({
      kind: "amount_mismatch",
      differences: ["amount"],
      proposedAction: "review",
    });
  });

  it("reports a refunded-total mismatch even when the status looks paid", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ amountRefundedPaise: 4000 })],
      localPayments: [localPayment({ status: "partially_refunded" })],
      // No local refund row: the provider says 4000 paise came back.
    });

    expect(report.payments[0]).toMatchObject({
      kind: "amount_mismatch",
      providerRefundedPaise: 4000,
      localRefundedPaise: 0,
    });
    expect(report.payments[0]?.differences).toContain("refunded");
  });

  it("reports a status mismatch when the provider captured but we are still open", () => {
    const report = reconcile({
      providerPayments: [providerPayment()],
      localPayments: [localPayment({ status: "created" })],
    });

    expect(report.counts.paymentStatusMismatch).toBe(1);
    expect(report.payments[0]).toMatchObject({
      kind: "status_mismatch",
      proposedAction: "check_webhook_delivery",
    });
  });

  it("reports a provider payment with no local row as missing locally", () => {
    const report = reconcile({ providerPayments: [providerPayment()] });

    expect(report.counts.paymentsMissingLocally).toBe(1);
    expect(report.payments[0]).toMatchObject({
      kind: "missing_locally",
      providerPaymentId: "pay_1",
      localPaymentId: null,
      proposedAction: "check_webhook_delivery",
    });
  });

  it("reports a paid local payment the provider does not list as missing remotely", () => {
    const report = reconcile({ localPayments: [localPayment()] });

    expect(report.counts.paymentsMissingRemotely).toBe(1);
    expect(report.payments[0]).toMatchObject({
      kind: "missing_remotely",
      providerPaymentId: "pay_1",
      localPaymentId: PAYMENT_ID,
      proposedAction: "review",
    });
  });

  it("does not flag an unpaid open payment: it simply has no provider payment yet", () => {
    const report = reconcile({
      localPayments: [localPayment({ providerPaymentId: null, status: "created" })],
    });

    expect(report.balanced).toBe(true);
    expect(report.counts.paymentsAwaitingProvider).toBe(1);
    expect(report.payments).toHaveLength(0);
  });

  it("compares integer paise exactly", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ amountPaise: 10000 })],
      localPayments: [localPayment({ amountPaise: 10001 })],
    });

    expect(report.payments[0]?.kind).toBe("amount_mismatch");
  });
});

describe("reconcilePayments: refunds", () => {
  it("reports a refund amount mismatch", () => {
    const report = reconcile({
      providerPayments: [providerPayment({ amountRefundedPaise: 4000 })],
      localPayments: [localPayment({ status: "partially_refunded" })],
      providerRefunds: [providerRefund({ amountPaise: 4000 })],
      localRefunds: [localRefund({ amountPaise: 3000 })],
    });

    expect(report.counts.refundAmountMismatch).toBe(1);
    expect(report.refunds[0]).toMatchObject({
      kind: "amount_mismatch",
      providerAmountPaise: 4000,
      localAmountPaise: 3000,
      proposedAction: "review",
    });
  });

  it("reports a refund status mismatch and points at the webhook", () => {
    const report = reconcile({
      providerRefunds: [providerRefund({ status: "processed" })],
      localRefunds: [localRefund({ status: "pending" })],
    });

    expect(report.counts.refundStatusMismatch).toBe(1);
    expect(report.refunds[0]).toMatchObject({
      kind: "status_mismatch",
      providerStatus: "processed",
      localStatus: "pending",
      proposedAction: "check_webhook_delivery",
    });
  });

  it("reports a provider refund with no local row as missing locally", () => {
    const report = reconcile({ providerRefunds: [providerRefund()] });

    expect(report.counts.refundsMissingLocally).toBe(1);
    expect(report.refunds[0]).toMatchObject({
      kind: "missing_locally",
      providerRefundId: "rfnd_1",
      providerPaymentId: "pay_1",
      localRefundId: null,
      proposedAction: "check_webhook_delivery",
    });
  });

  it("reports a processed local refund the provider does not list as missing remotely", () => {
    const report = reconcile({ localRefunds: [localRefund()] });

    expect(report.counts.refundsMissingRemotely).toBe(1);
    expect(report.refunds[0]).toMatchObject({
      kind: "missing_remotely",
      localRefundId: REFUND_ID,
      localStatus: "processed",
      proposedAction: "review",
    });
  });

  it("does not flag a pending refund that has no provider id yet", () => {
    const report = reconcile({
      localRefunds: [localRefund({ providerRefundId: null, status: "pending" })],
    });

    expect(report.balanced).toBe(true);
    expect(report.counts.refundsAwaitingProvider).toBe(1);
    expect(report.refunds).toHaveLength(0);
  });
});
