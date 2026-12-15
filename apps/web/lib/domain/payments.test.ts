import { describe, expect, it } from "vitest";
import {
  PAYMENT_STATUSES,
  canTransitionPayment,
  decideBookingPayment,
  decidePaymentAmount,
  decideRefund,
  isPaidStatus,
  isPaymentStatus,
  receiptTotals,
  type ReceiptLine,
  type ReceiptPayment,
} from "./payments";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const HOUR_MS = 3_600_000;
const STARTS_AT = new Date(NOW.getTime() + 5 * HOUR_MS);

describe("payment statuses", () => {
  it("knows every database enum value and nothing else", () => {
    expect(PAYMENT_STATUSES).toHaveLength(8);

    for (const status of PAYMENT_STATUSES) {
      expect(isPaymentStatus(status)).toBe(true);
    }

    expect(isPaymentStatus("paid")).toBe(false);
    expect(isPaymentStatus("")).toBe(false);
    expect(isPaymentStatus(undefined)).toBe(false);
    expect(isPaymentStatus(42)).toBe(false);
  });

  it("marks captured and refund-related statuses as paid", () => {
    expect(isPaidStatus("captured")).toBe(true);
    expect(isPaidStatus("partially_refunded")).toBe(true);
    expect(isPaidStatus("refunded")).toBe(true);
    expect(isPaidStatus("created")).toBe(false);
    expect(isPaidStatus("pending")).toBe(false);
    expect(isPaidStatus("authorized")).toBe(false);
    expect(isPaidStatus("failed")).toBe(false);
    expect(isPaidStatus("cancelled")).toBe(false);
  });

  it("walks the happy path from created to captured", () => {
    expect(canTransitionPayment("created", "pending")).toBe(true);
    expect(canTransitionPayment("pending", "authorized")).toBe(true);
    expect(canTransitionPayment("authorized", "captured")).toBe(true);
    expect(canTransitionPayment("captured", "partially_refunded")).toBe(true);
    expect(canTransitionPayment("partially_refunded", "refunded")).toBe(true);
  });

  it("allows a full refund straight from captured", () => {
    expect(canTransitionPayment("captured", "refunded")).toBe(true);
  });

  it("allows a webhook to capture a payment whose earlier events were missed", () => {
    expect(canTransitionPayment("created", "captured")).toBe(true);
    expect(canTransitionPayment("pending", "captured")).toBe(true);
  });

  it("treats the same status as an idempotent no-op", () => {
    for (const status of PAYMENT_STATUSES) {
      expect(canTransitionPayment(status, status)).toBe(true);
    }
  });

  it("rejects backward moves, so a late webhook cannot undo a capture", () => {
    expect(canTransitionPayment("captured", "authorized")).toBe(false);
    expect(canTransitionPayment("captured", "failed")).toBe(false);
    expect(canTransitionPayment("captured", "pending")).toBe(false);
    expect(canTransitionPayment("refunded", "captured")).toBe(false);
    expect(canTransitionPayment("partially_refunded", "captured")).toBe(false);
  });

  it("keeps terminal states terminal", () => {
    expect(canTransitionPayment("failed", "captured")).toBe(false);
    expect(canTransitionPayment("cancelled", "captured")).toBe(false);
    expect(canTransitionPayment("refunded", "partially_refunded")).toBe(false);
  });

  it("rejects unknown values on either side", () => {
    expect(canTransitionPayment("paid", "captured")).toBe(false);
    expect(canTransitionPayment("captured", "settled")).toBe(false);
    expect(canTransitionPayment(null, "captured")).toBe(false);
  });
});

describe("decidePaymentAmount", () => {
  it("charges the full price when no deposit is required", () => {
    expect(
      decidePaymentAmount({ pricePaise: 20000, depositRequired: false, depositPaise: 10000 }),
    ).toEqual({
      purpose: "full",
      amountPaise: 20000,
      balancePaise: 0,
      requiresPayment: true,
      depositRequired: false,
    });
  });

  it("charges the deposit when required and leaves the balance", () => {
    expect(
      decidePaymentAmount({ pricePaise: 20000, depositRequired: true, depositPaise: 10000 }),
    ).toEqual({
      purpose: "deposit",
      amountPaise: 10000,
      balancePaise: 10000,
      requiresPayment: true,
      depositRequired: true,
    });
  });

  it("never charges more than the price", () => {
    const decision = decidePaymentAmount({
      pricePaise: 5000,
      depositRequired: true,
      depositPaise: 10000,
    });

    expect(decision.purpose).toBe("deposit");
    expect(decision.amountPaise).toBe(5000);
    expect(decision.balancePaise).toBe(0);
  });

  it("falls back to the full price when the deposit is misconfigured to zero", () => {
    const decision = decidePaymentAmount({
      pricePaise: 20000,
      depositRequired: true,
      depositPaise: 0,
    });

    expect(decision.purpose).toBe("full");
    expect(decision.amountPaise).toBe(20000);
  });

  it("asks for nothing on a free appointment", () => {
    expect(
      decidePaymentAmount({ pricePaise: 0, depositRequired: true, depositPaise: 10000 }),
    ).toEqual({
      purpose: "full",
      amountPaise: 0,
      balancePaise: 0,
      requiresPayment: false,
      depositRequired: true,
    });
  });

  it("sanitises malformed and negative amounts", () => {
    expect(
      decidePaymentAmount({ pricePaise: -100, depositRequired: false, depositPaise: 10000 }),
    ).toMatchObject({ amountPaise: 0, balancePaise: 0, requiresPayment: false });

    expect(
      decidePaymentAmount({ pricePaise: Number.NaN, depositRequired: true, depositPaise: 10000 }),
    ).toMatchObject({ amountPaise: 0, requiresPayment: false });

    expect(
      decidePaymentAmount({ pricePaise: 20_000.9, depositRequired: false, depositPaise: 0 }),
    ).toMatchObject({ amountPaise: 20_000 });
  });
});

describe("decideBookingPayment", () => {
  const base = { pricePaise: 20000, depositPaise: 10000 };

  it("asks for nothing when paying at the shop (the default)", () => {
    expect(
      decideBookingPayment({ ...base, depositRequired: false, prepayRequired: false }),
    ).toEqual({
      purpose: "full",
      amountPaise: 0,
      balancePaise: 20000,
      requiresPayment: false,
      depositRequired: false,
    });
  });

  it("charges the deposit when A8 requires one", () => {
    expect(decideBookingPayment({ ...base, depositRequired: true, prepayRequired: false })).toEqual(
      {
        purpose: "deposit",
        amountPaise: 10000,
        balancePaise: 10000,
        requiresPayment: true,
        depositRequired: true,
      },
    );
  });

  it("charges the full price when the prepay policy is on", () => {
    expect(decideBookingPayment({ ...base, depositRequired: false, prepayRequired: true })).toEqual(
      {
        purpose: "full",
        amountPaise: 20000,
        balancePaise: 0,
        requiresPayment: true,
        depositRequired: false,
      },
    );
  });

  it("prefers the deposit when both apply", () => {
    expect(decideBookingPayment({ ...base, depositRequired: true, prepayRequired: true })).toMatchObject(
      { purpose: "deposit", amountPaise: 10000 },
    );
  });

  it("asks for nothing on a free appointment even when prepay is on", () => {
    expect(
      decideBookingPayment({
        pricePaise: 0,
        depositPaise: 10000,
        depositRequired: false,
        prepayRequired: true,
      }).requiresPayment,
    ).toBe(false);
  });
});

describe("decideRefund", () => {
  it("refunds in full well inside the free cancel window", () => {
    expect(
      decideRefund({
        startsAt: STARTS_AT,
        now: NOW,
        paidPaise: 10000,
        freeCancelHours: 2,
      }),
    ).toEqual({ eligible: true, refundPaise: 10000, reason: "free_cancel_window" });
  });

  it("still refunds exactly on the window edge, and a second later it does not", () => {
    const startsAt = new Date(NOW.getTime() + 2 * HOUR_MS);

    expect(
      decideRefund({ startsAt, now: NOW, paidPaise: 10000, freeCancelHours: 2 }).eligible,
    ).toBe(true);

    const oneMsLate = new Date(NOW.getTime() + 1);
    const onEdge = decideRefund({
      startsAt,
      now: oneMsLate,
      paidPaise: 10000,
      freeCancelHours: 2,
    });

    expect(onEdge.eligible).toBe(false);
    expect(onEdge.reason).toBe("outside_cancel_window");
    expect(onEdge.refundPaise).toBe(0);
  });

  it("refuses outside the window, including after the appointment started", () => {
    expect(
      decideRefund({
        startsAt: new Date(NOW.getTime() + HOUR_MS),
        now: NOW,
        paidPaise: 10000,
        freeCancelHours: 2,
      }),
    ).toEqual({ eligible: false, refundPaise: 0, reason: "outside_cancel_window" });

    expect(
      decideRefund({
        startsAt: new Date(NOW.getTime() - HOUR_MS),
        now: NOW,
        paidPaise: 10000,
        freeCancelHours: 2,
      }).eligible,
    ).toBe(false);
  });

  it("refunds only the remaining amount after an earlier partial refund", () => {
    expect(
      decideRefund({
        startsAt: STARTS_AT,
        now: NOW,
        paidPaise: 10000,
        alreadyRefundedPaise: 4000,
        freeCancelHours: 2,
      }).refundPaise,
    ).toBe(6000);
  });

  it("refunds nothing when nothing is left", () => {
    expect(
      decideRefund({
        startsAt: STARTS_AT,
        now: NOW,
        paidPaise: 10000,
        alreadyRefundedPaise: 10000,
        freeCancelHours: 2,
      }),
    ).toEqual({ eligible: false, refundPaise: 0, reason: "nothing_paid" });

    expect(
      decideRefund({ startsAt: STARTS_AT, now: NOW, paidPaise: 0, freeCancelHours: 2 }),
    ).toEqual({ eligible: false, refundPaise: 0, reason: "nothing_paid" });
  });

  it("fails closed on an unparseable start or now", () => {
    expect(
      decideRefund({
        startsAt: "not-a-date",
        now: NOW,
        paidPaise: 10000,
        freeCancelHours: 2,
      }),
    ).toEqual({ eligible: false, refundPaise: 0, reason: "invalid_time" });

    expect(
      decideRefund({
        startsAt: STARTS_AT,
        now: new Date(Number.NaN),
        paidPaise: 10000,
        freeCancelHours: 2,
      }),
    ).toEqual({ eligible: false, refundPaise: 0, reason: "invalid_time" });
  });

  it("accepts an ISO string start with an offset", () => {
    expect(
      decideRefund({
        startsAt: "2026-12-15T18:00:00+05:30",
        now: NOW,
        paidPaise: 10000,
        freeCancelHours: 2,
      }).eligible,
    ).toBe(true);
  });
});

describe("receiptTotals", () => {
  const lines: ReceiptLine[] = [
    { label: "Haircut", kind: "service", amountPaise: 20000 },
    { label: "Beard trim", kind: "service", amountPaise: 12000 },
    { label: "Welcome coupon", kind: "discount", amountPaise: 2000 },
  ];

  function paid(amountPaise: number, overrides: Partial<ReceiptPayment> = {}): ReceiptPayment {
    return { amountPaise, status: "captured", ...overrides };
  }

  it("totals charges, discounts and an unpaid balance", () => {
    expect(receiptTotals({ lines, payments: [] })).toEqual({
      chargesPaise: 32000,
      discountsPaise: 2000,
      totalPaise: 30000,
      paidPaise: 0,
      refundedPaise: 0,
      netPaidPaise: 0,
      balanceDuePaise: 30000,
    });
  });

  it("counts only captured money as paid", () => {
    const totals = receiptTotals({
      lines,
      payments: [
        paid(10000),
        { amountPaise: 20000, status: "authorized" },
        { amountPaise: 5000, status: "created" },
        { amountPaise: 5000, status: "failed" },
      ],
    });

    expect(totals.paidPaise).toBe(10000);
    expect(totals.balanceDuePaise).toBe(20000);
  });

  it("subtracts refunds once", () => {
    const totals = receiptTotals({
      lines,
      payments: [
        paid(10000, { status: "partially_refunded", refundedPaise: 4000 }),
        paid(20000),
        paid(2000, { status: "refunded", refundedPaise: 2000 }),
      ],
    });

    expect(totals.paidPaise).toBe(32000);
    expect(totals.refundedPaise).toBe(6000);
    expect(totals.netPaidPaise).toBe(26000);
    expect(totals.balanceDuePaise).toBe(4000);
  });

  it("clamps a refund to the payment it belongs to", () => {
    const totals = receiptTotals({
      lines,
      payments: [paid(10000, { status: "refunded", refundedPaise: 90000 })],
    });

    expect(totals.refundedPaise).toBe(10000);
    expect(totals.netPaidPaise).toBe(0);
  });

  it("never shows a negative balance when the customer overpaid", () => {
    const totals = receiptTotals({ lines, payments: [paid(50000)] });

    expect(totals.balanceDuePaise).toBe(0);
    expect(totals.netPaidPaise).toBe(50000);
  });

  it("treats a discount larger than the charges as a zero total", () => {
    const totals = receiptTotals({
      lines: [
        { label: "Haircut", kind: "service", amountPaise: 1000 },
        { label: "Coupon", kind: "discount", amountPaise: 5000 },
      ],
      payments: [],
    });

    expect(totals.totalPaise).toBe(0);
    expect(totals.balanceDuePaise).toBe(0);
  });

  it("sanitises malformed values", () => {
    const totals = receiptTotals({
      lines: [
        { label: "Haircut", kind: "service", amountPaise: Number.NaN },
        { label: "Negative", kind: "other", amountPaise: -500 },
      ],
      payments: [paid(Number.POSITIVE_INFINITY), paid(-100)],
    });

    expect(totals.totalPaise).toBe(0);
    expect(totals.paidPaise).toBe(0);
  });
});
