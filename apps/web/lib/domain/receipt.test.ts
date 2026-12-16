import { describe, expect, it } from "vitest";
import {
  buildReceipt,
  RECEIPT_NOTE,
  receiptNumberFor,
  renderReceiptHtml,
  type BuildReceiptInput,
  type ReceiptPaymentInput,
  type ReceiptRefundInput,
} from "./receipt";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";
const SECOND_PAYMENT_ID = "d0000000-0000-4000-8000-000000000082";
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";

const SHOP = {
  name: "HoneyGlow",
  address: "CNR School opposite, Walajapet, Ranipet",
  phone: "+91 95383 29732",
};

function payment(overrides: Partial<ReceiptPaymentInput> = {}): ReceiptPaymentInput {
  return {
    id: PAYMENT_ID,
    purpose: "deposit",
    status: "captured",
    amountPaise: 10000,
    method: "upi",
    createdAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function refund(overrides: Partial<ReceiptRefundInput> = {}): ReceiptRefundInput {
  return {
    id: "d0000000-0000-4000-8000-000000000091",
    paymentId: PAYMENT_ID,
    amountPaise: 10000,
    status: "processed",
    createdAt: "2026-12-14T10:00:00.000Z",
    processedAt: "2026-12-14T10:01:00.000Z",
    ...overrides,
  };
}

function input(overrides: Partial<BuildReceiptInput> = {}): BuildReceiptInput {
  return {
    receiptNumber: receiptNumberFor(PAYMENT_ID),
    issuedAt: NOW,
    timeZone: "Asia/Kolkata",
    shop: SHOP,
    appointment: {
      id: APPOINTMENT_ID,
      status: "confirmed",
      startsAt: "2026-12-15T12:00:00.000Z",
      staffName: "Barber A",
      pricePaise: 30000,
      services: [
        { name: "Haircut", pricePaise: 20000, quantity: 1 },
        { name: "Beard trim", pricePaise: 10000, quantity: 1 },
      ],
    },
    payments: [payment()],
    refunds: [],
    ...overrides,
  };
}

describe("receiptNumberFor", () => {
  it("is short, stable and derived from the payment id", () => {
    expect(receiptNumberFor(PAYMENT_ID)).toBe("RCPT-D0000000");
    expect(receiptNumberFor(PAYMENT_ID)).toBe(receiptNumberFor(PAYMENT_ID));
    expect(receiptNumberFor("")).toBe("RCPT");
  });
});

describe("buildReceipt", () => {
  it("is a payment receipt, never a GST invoice", () => {
    const receipt = buildReceipt(input());

    expect(receipt.kind).toBe("payment_receipt");
    expect(receipt.gstInvoice).toBe(false);
    expect(receipt.note).toBe(RECEIPT_NOTE);
    expect(receipt.note).toMatch(/not a GST invoice/i);
    expect(JSON.stringify(receipt)).not.toMatch(/"gstin"|hsn|sac|cgst|sgst|igst/i);
  });

  it("keeps the shop facts and the appointment snapshot", () => {
    const receipt = buildReceipt(input());

    expect(receipt.shop).toEqual(SHOP);
    expect(receipt.appointment).toEqual({
      id: APPOINTMENT_ID,
      status: "confirmed",
      startsAt: "2026-12-15T12:00:00.000Z",
      staffName: "Barber A",
      pricePaise: 30000,
    });
    expect(receipt.issuedAt).toBe(NOW.toISOString());
    expect(receipt.currency).toBe("INR");
    expect(receipt.timeZone).toBe("Asia/Kolkata");
  });

  it("totals a deposit plus balance against the price snapshot", () => {
    const receipt = buildReceipt(
      input({
        payments: [
          payment({ id: PAYMENT_ID, purpose: "deposit", amountPaise: 10000 }),
          payment({
            id: SECOND_PAYMENT_ID,
            purpose: "balance",
            amountPaise: 20000,
            method: "cash",
          }),
        ],
      }),
    );

    expect(receipt.totals).toMatchObject({
      chargesPaise: 30000,
      discountsPaise: 0,
      totalPaise: 30000,
      paidPaise: 30000,
      refundedPaise: 0,
      netPaidPaise: 30000,
      balanceDuePaise: 0,
    });
  });

  it("counts only captured money and subtracts processed refunds once", () => {
    const receipt = buildReceipt(
      input({
        payments: [
          payment({ id: PAYMENT_ID, amountPaise: 10000, status: "captured" }),
          payment({ id: SECOND_PAYMENT_ID, amountPaise: 20000, status: "created" }),
        ],
        refunds: [refund({ amountPaise: 4000 })],
      }),
    );

    expect(receipt.totals.paidPaise).toBe(10000);
    expect(receipt.totals.refundedPaise).toBe(4000);
    expect(receipt.totals.netPaidPaise).toBe(6000);
    expect(receipt.totals.balanceDuePaise).toBe(24000);
    expect(receipt.payments.find((row) => row.id === PAYMENT_ID)?.refundedPaise).toBe(4000);
  });

  it("does not subtract a pending or failed refund before the provider processes it", () => {
    const receipt = buildReceipt(
      input({
        refunds: [
          refund({ id: "r1", status: "pending", amountPaise: 5000 }),
          refund({ id: "r2", status: "failed", amountPaise: 3000 }),
        ],
      }),
    );

    expect(receipt.totals.refundedPaise).toBe(0);
    expect(receipt.totals.netPaidPaise).toBe(10000);
    expect(receipt.refunds).toHaveLength(2);
  });

  it("shows a cancelled booking as fully discounted and nothing owed", () => {
    const receipt = buildReceipt(
      input({
        appointment: {
          ...input().appointment,
          status: "cancelled",
        },
        refunds: [refund()],
      }),
    );

    expect(receipt.lines).toContainEqual({
      label: "Booking cancelled",
      kind: "discount",
      amountPaise: 30000,
    });
    expect(receipt.totals.totalPaise).toBe(0);
    expect(receipt.totals.balanceDuePaise).toBe(0);
    expect(receipt.totals.netPaidPaise).toBe(0);
  });

  it("adds an adjustment line when the snapshot differs from the service lines", () => {
    const receipt = buildReceipt(
      input({
        appointment: {
          ...input().appointment,
          pricePaise: 32000,
        },
      }),
    );

    expect(receipt.lines).toContainEqual({
      label: "Price adjustment",
      kind: "other",
      amountPaise: 2000,
    });
    expect(receipt.totals.totalPaise).toBe(32000);

    const discounted = buildReceipt(
      input({ appointment: { ...input().appointment, pricePaise: 28000 } }),
    );

    expect(discounted.lines).toContainEqual({
      label: "Price adjustment",
      kind: "discount",
      amountPaise: 2000,
    });
    expect(discounted.totals.totalPaise).toBe(28000);
  });

  it("labels a multi-quantity service line", () => {
    const receipt = buildReceipt(
      input({
        appointment: {
          ...input().appointment,
          pricePaise: 20000,
          services: [{ name: "Haircut", pricePaise: 10000, quantity: 2 }],
        },
      }),
    );

    expect(receipt.lines[0]).toEqual({
      label: "Haircut x2",
      kind: "service",
      amountPaise: 20000,
    });
  });
});

describe("renderReceiptHtml", () => {
  it("prints the shop, the totals and the not-a-GST-invoice note", () => {
    const html = renderReceiptHtml(buildReceipt(input()));

    expect(html).toContain("HoneyGlow");
    expect(html).toContain("CNR School opposite");
    expect(html).toContain("Balance due");
    expect(html).toContain("not a GST invoice");
    expect(html).not.toMatch(/gstin|hsn|sac/i);
  });

  it("escapes every dynamic value", () => {
    const html = renderReceiptHtml(
      buildReceipt(
        input({
          shop: {
            name: '<script>alert("x")</script>',
            address: "A & B <b>",
            phone: "+91 95383 29732",
          },
          appointment: {
            ...input().appointment,
            services: [{ name: "<img src=x onerror=alert(1)>", pricePaise: 100, quantity: 1 }],
          },
        }),
      ),
    );

    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B &lt;b&gt;");
  });
});
