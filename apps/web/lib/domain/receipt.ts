/**
 * Payment receipt builder (Phase 4, T4).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md §4): no
 * clock reads, no network and no database. The shop details, the appointment,
 * the payment and refund rows and the issue time are all inputs, so a receipt
 * is a function of stored data and every rule is unit-testable.
 *
 * ## What a receipt is (and is not)
 *
 * The shop is not GST registered (docs/SHOP.md), so this is a plain payment
 * receipt, never a tax invoice: there is no GSTIN, no HSN/SAC code, no tax
 * split and no invoice numbering. `gstInvoice` is always false and the note
 * says so in words. Only integer paise are used; the amounts come from the
 * payment rows, never from a client.
 *
 * ## Totals
 *
 * `receiptTotals` (lib/domain/payments.ts) does the arithmetic. Per-payment
 * refunded amounts are derived here from the refund rows (processed only), so
 * the payment list and the refund list can never disagree. A pending refund is
 * shown as pending but is not subtracted from the paid total until the
 * provider reports it processed.
 *
 * No card or UPI data exists anywhere in the receipt: payments carry an id,
 * an amount, a status and an optional method name.
 */

import { formatPaise } from "../money";
import {
  receiptTotals,
  type PaymentPurpose,
  type PaymentStatus,
  type ReceiptLine,
  type ReceiptPayment,
  type ReceiptTotals,
} from "./payments";

/** The line every receipt carries instead of a GST invoice number. */
export const RECEIPT_NOTE =
  "Payment receipt only - not a GST invoice. The shop is not GST registered, so no GST is charged.";

export type ReceiptRefundStatus = "pending" | "processed" | "failed";

/** The shop facts printed on a receipt (docs/SHOP.md, never invented here). */
export interface ReceiptShop {
  name: string;
  address: string;
  phone: string;
}

/** One service snapshot of the appointment, in paise. */
export interface ReceiptServiceLine {
  name: string;
  pricePaise: number;
  quantity: number;
}

export interface ReceiptAppointmentInput {
  id: string;
  status: string;
  /** ISO instant of the appointment start. */
  startsAt: string;
  staffName: string | null;
  /** The appointment's price snapshot, in paise. */
  pricePaise: number;
  services: readonly ReceiptServiceLine[];
}

export interface ReceiptPaymentInput {
  id: string;
  purpose: PaymentPurpose;
  status: PaymentStatus;
  amountPaise: number;
  method: string | null;
  createdAt: string;
}

export interface ReceiptRefundInput {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: ReceiptRefundStatus;
  createdAt: string;
  processedAt: string | null;
}

export interface BuildReceiptInput {
  /** Stable, human-readable number derived from the payment (see receiptNumberFor). */
  receiptNumber: string;
  issuedAt: Date;
  /** IANA zone the UI should format the ISO instants in. */
  timeZone: string;
  shop: ReceiptShop;
  appointment: ReceiptAppointmentInput;
  payments: readonly ReceiptPaymentInput[];
  refunds: readonly ReceiptRefundInput[];
}

export interface ReceiptPaymentLine extends ReceiptPaymentInput {
  /** Processed refunds of this payment, in paise. */
  refundedPaise: number;
}

export interface Receipt {
  kind: "payment_receipt";
  /** Always false: the shop is not GST registered. */
  gstInvoice: false;
  note: string;
  receiptNumber: string;
  /** ISO instant. */
  issuedAt: string;
  currency: "INR";
  timeZone: string;
  shop: ReceiptShop;
  appointment: {
    id: string;
    status: string;
    startsAt: string;
    staffName: string | null;
    pricePaise: number;
  };
  lines: ReceiptLine[];
  payments: ReceiptPaymentLine[];
  refunds: ReceiptRefundInput[];
  totals: ReceiptTotals;
}

/**
 * A short, stable receipt number from a payment id:
 * `RCPT-` plus the first eight hex characters, upper-cased.
 * Not a tax invoice number - there is no GST registration to number against.
 */
export function receiptNumberFor(paymentId: string): string {
  const compact = paymentId.replace(/[^0-9a-zA-Z]/g, "").toUpperCase();

  return compact.length === 0 ? "RCPT" : `RCPT-${compact.slice(0, 8)}`;
}

/** Sum of a payment's refunds that the provider has actually processed. */
function processedRefundsByPayment(
  refunds: readonly ReceiptRefundInput[],
): ReadonlyMap<string, number> {
  const totals = new Map<string, number>();

  for (const refund of refunds) {
    if (refund.status !== "processed") {
      continue;
    }

    const amount =
      Number.isFinite(refund.amountPaise) && refund.amountPaise > 0
        ? Math.floor(refund.amountPaise)
        : 0;

    totals.set(refund.paymentId, (totals.get(refund.paymentId) ?? 0) + amount);
  }

  return totals;
}

/**
 * Builds the receipt of one appointment from its stored snapshots.
 *
 * The service lines come from `appointment_services`; when their sum differs
 * from the appointment's price snapshot the difference is shown as an explicit
 * adjustment line, so the receipt total always equals the price the booking
 * was made at. A cancelled appointment gets a cancellation discount for the
 * rest, because the service was not delivered and nothing more is owed.
 */
export function buildReceipt(input: BuildReceiptInput): Receipt {
  const lines: ReceiptLine[] = input.appointment.services.map((service) => {
    const quantity = Number.isFinite(service.quantity)
      ? Math.max(1, Math.floor(service.quantity))
      : 1;
    const price = Number.isFinite(service.pricePaise)
      ? Math.max(0, Math.floor(service.pricePaise))
      : 0;

    return {
      label: quantity > 1 ? `${service.name} x${quantity}` : service.name,
      kind: "service",
      amountPaise: price * quantity,
    };
  });

  const servicesTotal = lines.reduce((sum, line) => sum + line.amountPaise, 0);
  const snapshot = Number.isFinite(input.appointment.pricePaise)
    ? Math.max(0, Math.floor(input.appointment.pricePaise))
    : 0;
  const adjustment = snapshot - servicesTotal;

  if (adjustment > 0) {
    lines.push({ label: "Price adjustment", kind: "other", amountPaise: adjustment });
  } else if (adjustment < 0) {
    lines.push({ label: "Price adjustment", kind: "discount", amountPaise: -adjustment });
  }

  const charges = lines
    .filter((line) => line.kind !== "discount")
    .reduce((sum, line) => sum + line.amountPaise, 0);
  const discounts = lines
    .filter((line) => line.kind === "discount")
    .reduce((sum, line) => sum + line.amountPaise, 0);

  if (input.appointment.status === "cancelled" && charges - discounts > 0) {
    lines.push({ label: "Booking cancelled", kind: "discount", amountPaise: charges - discounts });
  }

  const refundedByPayment = processedRefundsByPayment(input.refunds);
  const payments: ReceiptPaymentLine[] = input.payments.map((payment) => ({
    ...payment,
    refundedPaise: refundedByPayment.get(payment.id) ?? 0,
  }));

  const totalsForReceipt: ReceiptPayment[] = payments.map((payment) => ({
    amountPaise: payment.amountPaise,
    status: payment.status,
    refundedPaise: payment.refundedPaise,
  }));

  return {
    kind: "payment_receipt",
    gstInvoice: false,
    note: RECEIPT_NOTE,
    receiptNumber: input.receiptNumber,
    issuedAt: input.issuedAt.toISOString(),
    currency: "INR",
    timeZone: input.timeZone,
    shop: input.shop,
    appointment: {
      id: input.appointment.id,
      status: input.appointment.status,
      startsAt: input.appointment.startsAt,
      staffName: input.appointment.staffName,
      pricePaise: snapshot,
    },
    lines,
    payments,
    refunds: [...input.refunds],
    totals: receiptTotals({ lines, payments: totalsForReceipt }),
  };
}

// ---------------------------------------------------------------------------
// Printable HTML (same data as the JSON, no PDF dependency)
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInstant(instant: string, timeZone: string): string {
  const date = new Date(instant);

  if (Number.isNaN(date.getTime())) {
    return escapeHtml(instant);
  }

  return escapeHtml(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(date),
  );
}

function row(label: string, value: string): string {
  return `<tr><th>${escapeHtml(label)}</th><td>${value}</td></tr>`;
}

/**
 * A printable page of the same receipt. Every dynamic value is escaped; the
 * page loads nothing external, so it works offline and prints as one page.
 */
export function renderReceiptHtml(receipt: Receipt): string {
  const lineRows = receipt.lines
    .map(
      (line) =>
        `<tr><td>${escapeHtml(line.label)}</td><td class="num">${
          line.kind === "discount" ? "-" : ""
        }${escapeHtml(formatPaise(line.amountPaise))}</td></tr>`,
    )
    .join("\n");

  const paymentRows = receipt.payments
    .map(
      (payment) =>
        `<tr><td>${escapeHtml(payment.purpose)}</td><td>${escapeHtml(payment.status)}${
          payment.method === null ? "" : ` (${escapeHtml(payment.method)})`
        }</td><td class="num">${escapeHtml(formatPaise(payment.amountPaise))}</td><td class="num">${
          payment.refundedPaise > 0 ? "-" + escapeHtml(formatPaise(payment.refundedPaise)) : "-"
        }</td></tr>`,
    )
    .join("\n");

  const refundRows = receipt.refunds
    .map(
      (refund) =>
        `<tr><td>${escapeHtml(refund.status)}</td><td class="num">${escapeHtml(
          formatPaise(refund.amountPaise),
        )}</td><td>${refund.processedAt === null ? "-" : formatInstant(refund.processedAt, receipt.timeZone)}</td></tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(receipt.receiptNumber)} - ${escapeHtml(receipt.shop.name)}</title>
<style>
  body { font-family: system-ui, sans-serif; color: #17140F; background: #F5F0E6; margin: 0; padding: 24px; }
  main { max-width: 640px; margin: 0 auto; background: #fff; border: 1px solid #ddd4c4; border-radius: 6px; padding: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: .04em; margin: 24px 0 8px; }
  p { margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 6px 4px; border-bottom: 1px solid #eee; }
  td.num, th.num { text-align: right; }
  .muted { color: #5C574E; font-size: 13px; }
  .note { margin-top: 16px; font-size: 12px; color: #7A2E26; }
  .totals td, .totals th { font-weight: 600; }
  @media print { body { background: #fff; padding: 0; } main { border: 0; } }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(receipt.shop.name)}</h1>
  <p>${escapeHtml(receipt.shop.address)}</p>
  <p>${escapeHtml(receipt.shop.phone)}</p>
  <h2>Receipt ${escapeHtml(receipt.receiptNumber)}</h2>
  <p class="muted">Issued ${formatInstant(receipt.issuedAt, receipt.timeZone)}</p>
  <p class="muted">Appointment ${formatInstant(receipt.appointment.startsAt, receipt.timeZone)} - ${escapeHtml(receipt.appointment.status)}${
    receipt.appointment.staffName === null ? "" : ` - ${escapeHtml(receipt.appointment.staffName)}`
  }</p>

  <h2>Services</h2>
  <table>
    <thead><tr><th>Item</th><th class="num">Amount</th></tr></thead>
    <tbody>
${lineRows}
    </tbody>
  </table>

  <h2>Payments</h2>
  <table>
    <thead><tr><th>Purpose</th><th>Status</th><th class="num">Amount</th><th class="num">Refunded</th></tr></thead>
    <tbody>
${paymentRows.length === 0 ? '<tr><td colspan="4">No online payment recorded.</td></tr>' : paymentRows}
    </tbody>
  </table>

  <h2>Refunds</h2>
  <table>
    <thead><tr><th>Status</th><th class="num">Amount</th><th>Processed</th></tr></thead>
    <tbody>
${refundRows.length === 0 ? '<tr><td colspan="3">No refund.</td></tr>' : refundRows}
    </tbody>
  </table>

  <h2>Totals</h2>
  <table class="totals">
    <tbody>
${row("Charges", escapeHtml(formatPaise(receipt.totals.chargesPaise)))}
${row("Discounts", "-" + escapeHtml(formatPaise(receipt.totals.discountsPaise)))}
${row("Total", escapeHtml(formatPaise(receipt.totals.totalPaise)))}
${row("Paid", escapeHtml(formatPaise(receipt.totals.paidPaise)))}
${row("Refunded", escapeHtml(formatPaise(receipt.totals.refundedPaise)))}
${row("Net paid", escapeHtml(formatPaise(receipt.totals.netPaidPaise)))}
${row("Balance due", escapeHtml(formatPaise(receipt.totals.balanceDuePaise)))}
    </tbody>
  </table>

  <p class="note">${escapeHtml(receipt.note)}</p>
</main>
</body>
</html>`;
}
