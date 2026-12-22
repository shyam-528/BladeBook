import { describe, expect, it } from "vitest";

import {
  methodBucket,
  summariseCashUp,
  type CashUpAppointment,
  type CashUpPayment,
  type CashUpRefund,
} from "./cashup";

const FROM = "2026-12-22T18:30:00.000Z"; // 2026-12-23 00:00 IST
const TO = "2026-12-23T18:30:00.000Z";

function payment(overrides: Partial<CashUpPayment> = {}): CashUpPayment {
  return {
    id: "pay-1",
    appointmentId: "appt-1",
    amountPaise: 20_000,
    status: "captured",
    method: "cash",
    capturedAt: "2026-12-23T05:00:00.000Z",
    createdAt: "2026-12-23T04:59:00.000Z",
    ...overrides,
  };
}

function refund(overrides: Partial<CashUpRefund> = {}): CashUpRefund {
  return {
    id: "refund-1",
    paymentId: "pay-1",
    amountPaise: 5_000,
    status: "processed",
    processedAt: "2026-12-23T06:00:00.000Z",
    createdAt: "2026-12-23T05:59:00.000Z",
    ...overrides,
  };
}

function appointment(overrides: Partial<CashUpAppointment> = {}): CashUpAppointment {
  return {
    id: "appt-1",
    staffId: "staff-a",
    status: "confirmed",
    pricePaise: 50_000,
    startsAt: "2026-12-23T05:00:00.000Z",
    ...overrides,
  };
}

describe("methodBucket", () => {
  it("maps the stored methods", () => {
    expect(methodBucket("cash")).toBe("cash");
    expect(methodBucket("UPI")).toBe("upi");
    expect(methodBucket("card")).toBe("card");
    expect(methodBucket("razorpay")).toBe("other");
    expect(methodBucket("wallet")).toBe("unknown");
    expect(methodBucket(null)).toBe("unknown");
  });
});

describe("summariseCashUp", () => {
  it("sums captured payments as integers by method, staff and total", () => {
    const summary = summariseCashUp({
      fromIso: FROM,
      toIso: TO,
      payments: [
        payment({ id: "p1", amountPaise: 20_000, method: "cash" }),
        payment({ id: "p2", amountPaise: 12_345, method: "upi", appointmentId: "appt-2" }),
        payment({
          id: "p3",
          amountPaise: 6_789,
          method: "card",
          appointmentId: null,
        }),
      ],
      refunds: [],
      appointments: [
        appointment(),
        appointment({ id: "appt-2", staffId: "staff-b", pricePaise: 12_345 }),
      ],
    });

    expect(summary.capturedPaise).toBe(39_134);
    expect(summary.refundedPaise).toBe(0);
    expect(summary.netPaise).toBe(39_134);
    expect(summary.counts.paymentsCounted).toBe(3);

    const byMethod = new Map(summary.byMethod.map((row) => [row.method, row]));

    expect(byMethod.get("cash")?.capturedPaise).toBe(20_000);
    expect(byMethod.get("upi")?.capturedPaise).toBe(12_345);
    expect(byMethod.get("card")?.capturedPaise).toBe(6_789);

    const byStaff = new Map(summary.byStaff.map((row) => [row.staffId, row]));

    expect(byStaff.get("staff-a")?.capturedPaise).toBe(20_000);
    expect(byStaff.get("staff-b")?.capturedPaise).toBe(12_345);
    expect(byStaff.get(null)?.capturedPaise).toBe(6_789);
  });

  it("ignores unpaid payments and money outside the day window", () => {
    const summary = summariseCashUp({
      fromIso: FROM,
      toIso: TO,
      payments: [
        payment({ id: "pending", status: "pending", capturedAt: null }),
        payment({ id: "failed", status: "failed", capturedAt: null }),
        payment({ id: "yesterday", capturedAt: "2026-12-22T05:00:00.000Z" }),
        payment({
          id: "created-earlier-captured-today",
          createdAt: "2026-12-21T05:00:00.000Z",
          capturedAt: "2026-12-23T07:00:00.000Z",
          amountPaise: 1_500,
        }),
      ],
      refunds: [],
      appointments: [],
    });

    // Only the payment captured inside the window counts, even though it was
    // created before it: the cash-up follows the money, not the row.
    expect(summary.capturedPaise).toBe(1_500);
    expect(summary.counts.paymentsCounted).toBe(1);
  });

  it("subtracts processed refunds and only notes pending ones", () => {
    const summary = summariseCashUp({
      fromIso: FROM,
      toIso: TO,
      payments: [payment({ amountPaise: 20_000, method: "cash" })],
      refunds: [
        refund({ id: "r1", amountPaise: 5_000, status: "processed" }),
        refund({ id: "r2", amountPaise: 2_000, status: "pending", processedAt: null }),
        refund({ id: "r3", amountPaise: 9_999, status: "failed", processedAt: null }),
      ],
      appointments: [appointment({ pricePaise: 20_000 })],
    });

    expect(summary.capturedPaise).toBe(20_000);
    expect(summary.refundedPaise).toBe(5_000);
    expect(summary.netPaise).toBe(15_000);
    expect(summary.counts.pendingRefundsPaise).toBe(2_000);

    expect(summary.byMethod.find((row) => row.method === "cash")).toEqual({
      method: "cash",
      capturedPaise: 20_000,
      refundedPaise: 5_000,
      netPaise: 15_000,
    });
    expect(summary.byStaff[0]).toEqual({
      staffId: "staff-a",
      capturedPaise: 20_000,
      refundedPaise: 5_000,
      netPaise: 15_000,
    });
  });

  it("builds the unpaid list from every payment of an appointment", () => {
    const summary = summariseCashUp({
      fromIso: FROM,
      toIso: TO,
      payments: [
        // A deposit paid last week: outside the window, still owed against.
        payment({
          id: "deposit",
          amountPaise: 10_000,
          capturedAt: "2026-12-15T05:00:00.000Z",
          createdAt: "2026-12-15T04:59:00.000Z",
        }),
        payment({
          id: "balance",
          appointmentId: "appt-paid",
          amountPaise: 15_000,
          capturedAt: "2026-12-23T06:00:00.000Z",
        }),
      ],
      refunds: [refund({ paymentId: "deposit", amountPaise: 2_000 })],
      appointments: [
        appointment({ id: "appt-1", pricePaise: 30_000, status: "completed" }),
        appointment({ id: "appt-cancelled", status: "cancelled", pricePaise: 30_000 }),
        appointment({ id: "appt-paid", staffId: "staff-b", pricePaise: 15_000 }),
      ],
    });

    // 30000 - (10000 - 2000) = 22000
    const unpaid = summary.unpaid.find((row) => row.appointmentId === "appt-1");

    expect(unpaid).toMatchObject({
      pricePaise: 30_000,
      paidPaise: 8_000,
      balancePaise: 22_000,
      status: "completed",
    });
    // Cancelled appointments are never in the unpaid list.
    expect(summary.unpaid.some((row) => row.appointmentId === "appt-cancelled")).toBe(false);
    // The second appointment is fully paid by the balance payment above.
    expect(summary.unpaid.some((row) => row.appointmentId === "appt-paid")).toBe(false);
    expect(summary.counts.unpaidCount).toBe(1);
  });

  it("never reports a negative balance", () => {
    const summary = summariseCashUp({
      fromIso: FROM,
      toIso: TO,
      payments: [payment({ amountPaise: 50_000 })],
      refunds: [],
      appointments: [appointment({ pricePaise: 30_000 })],
    });

    expect(summary.unpaid).toEqual([]);
    expect(summary.counts.unpaidCount).toBe(0);
  });

  it("returns zeroed buckets for an invalid window instead of NaN", () => {
    const summary = summariseCashUp({
      fromIso: "not-a-date",
      toIso: TO,
      payments: [payment()],
      refunds: [],
      appointments: [],
    });

    expect(summary.capturedPaise).toBe(0);
    expect(summary.netPaise).toBe(0);
    expect(summary.byMethod).toHaveLength(5);
    expect(summary.byMethod.every((row) => Number.isInteger(row.netPaise))).toBe(true);
  });
});
