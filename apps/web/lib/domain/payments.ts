/**
 * Pure payment rules (Phase 4, T1).
 *
 * Domain code is deterministic (docs/SPEC.md §4): no clock reads, no network
 * and no database. "Now" is an input, so every rule is unit-testable.
 *
 * ## What this module owns
 *
 * - How much to collect for an appointment: the deposit from A8 (SPEC §6,
 *   ₹100 by default) or the full price. The deposit policy itself lives in
 *   `lib/domain/policies.ts`; this module only turns its answer into a payment.
 * - Which `payment_status` moves are legal (the enum is in
 *   `supabase/migrations/20261209090000_extensions_enums.sql`).
 * - Whether a cancellation inside/outside the free window refunds money.
 * - Receipt totals, always in integer paise.
 *
 * ## Assumptions
 *
 * - Amounts are integer paise and never negative. Malformed values are
 *   sanitised (0) instead of throwing, like the other domain modules.
 * - A deposit is never larger than the appointment price: a ₹80 haircut can
 *   only require an ₹80 deposit, not ₹100.
 * - The free cancel window is inclusive: at exactly `free_cancel_hours`
 *   before the start the customer still gets a full refund. This matches
 *   "free cancel until 2 hours before" (SPEC §6) and the shop's refund rule
 *   (docs/SHOP.md: full refund if cancelled 2 hours before).
 * - Refunds are decided on the remaining captured amount (paid minus already
 *   refunded), so two partial refunds can never exceed what was paid.
 */

/** The `payment_status` enum values, in the database's order. */
export const PAYMENT_STATUSES = [
  "created",
  "pending",
  "authorized",
  "captured",
  "failed",
  "refunded",
  "partially_refunded",
  "cancelled",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** The `payment_purpose` enum values. */
export const PAYMENT_PURPOSES = ["deposit", "full", "balance", "product", "other"] as const;

export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

/** Narrows an unknown string (a database row, a webhook) to a known status. */
export function isPaymentStatus(value: unknown): value is PaymentStatus {
  return typeof value === "string" && (PAYMENT_STATUSES as readonly string[]).includes(value);
}

/**
 * Legal moves for one payment row.
 *
 * Only forward moves are allowed, so a late or reordered webhook can never
 * undo a captured payment (SPEC §8: retries and duplicates are harmless).
 * The three terminal states have no outgoing edge: a retry of a failed payment
 * is a new row with a new idempotency key, not an edit of the old one.
 *
 * A move to the same status is allowed as an idempotent no-op: Razorpay may
 * deliver `payment.captured` twice and the second delivery must change nothing.
 */
const ALLOWED_PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  created: ["pending", "authorized", "captured", "failed", "cancelled"],
  pending: ["authorized", "captured", "failed", "cancelled"],
  authorized: ["captured", "failed", "cancelled"],
  captured: ["partially_refunded", "refunded"],
  partially_refunded: ["partially_refunded", "refunded"],
  failed: [],
  refunded: [],
  cancelled: [],
};

/**
 * True when `from -> to` is a legal payment status move (same status counts as
 * an idempotent no-op). Unknown values are rejected.
 */
export function canTransitionPayment(from: unknown, to: unknown): boolean {
  if (!isPaymentStatus(from) || !isPaymentStatus(to)) {
    return false;
  }

  return from === to || ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

/** Statuses where money has actually been received. */
const PAID_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  "captured",
  "partially_refunded",
  "refunded",
]);

/** True when the status means the provider captured money. */
export function isPaidStatus(status: unknown): status is PaymentStatus {
  return isPaymentStatus(status) && PAID_STATUSES.has(status);
}

/** Coerces an unknown amount to a whole, non-negative number of paise. */
function toPaise(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export interface PaymentAmountInput {
  /** The appointment's snapshotted price, in paise. */
  pricePaise: number;
  /** The A8 answer: this customer must pay a deposit (see decideDeposit). */
  depositRequired: boolean;
  /** The configured deposit, in paise (settings `deposit_paise`, default 10000). */
  depositPaise: number;
}

export interface PaymentAmountDecision {
  /** What this payment is for. `deposit` only when money is actually due. */
  purpose: Extract<PaymentPurpose, "deposit" | "full">;
  /** Amount to collect now, in paise. 0 means no payment is needed. */
  amountPaise: number;
  /** What is left to collect at the shop, in paise. */
  balancePaise: number;
  /** True when a payment must be made before the booking is confirmed. */
  requiresPayment: boolean;
  /** The deposit flag that drove the decision (for the audit trail). */
  depositRequired: boolean;
}

/**
 * Decides the payment for an appointment: the deposit when A8 requires one,
 * otherwise the full price. The amount is capped at the price, and a free or
 * already-paid appointment asks for nothing.
 */
export function decidePaymentAmount(input: PaymentAmountInput): PaymentAmountDecision {
  const price = toPaise(input.pricePaise);
  const deposit = Math.min(toPaise(input.depositPaise), price);
  const wantsDeposit = input.depositRequired && deposit > 0 && price > 0;
  const amount = wantsDeposit ? deposit : price;

  return {
    purpose: wantsDeposit ? "deposit" : "full",
    amountPaise: amount,
    balancePaise: price - amount,
    requiresPayment: amount > 0,
    depositRequired: input.depositRequired,
  };
}

export interface BookingPaymentInput extends PaymentAmountInput {
  /**
   * True when the shop collects the full price before confirming
   * (settings `prepay_required`). False by default: "pay at shop".
   */
  prepayRequired: boolean;
}

/**
 * Decides whether a booking needs a payment at all, and how much.
 *
 * Pay at shop is the default (docs/SHOP.md), so nothing is collected unless
 * the A8 deposit applies (SPEC §6) or the owner turned on full prepayment.
 * When money is due, `decidePaymentAmount` decides deposit versus full.
 */
export function decideBookingPayment(input: BookingPaymentInput): PaymentAmountDecision {
  if (!input.depositRequired && !input.prepayRequired) {
    const price = toPaise(input.pricePaise);

    return {
      purpose: "full",
      amountPaise: 0,
      balancePaise: price,
      requiresPayment: false,
      depositRequired: false,
    };
  }

  return decidePaymentAmount(input);
}

/** Cancellation settings this module reads (SPEC §6, settings table). */
export interface RefundPolicySettings {
  /** Free cancel or reschedule until this many hours before the start. */
  freeCancelHours: number;
}

export type RefundReason =
  "free_cancel_window" | "outside_cancel_window" | "nothing_paid" | "invalid_time";

export interface RefundDecisionInput {
  /** The appointment start: a Date or an ISO instant with an offset. */
  startsAt: Date | string;
  /** Current time, always passed in. */
  now: Date;
  /** Captured money on this appointment, in paise. */
  paidPaise: number;
  /** Money already refunded, in paise (default 0). */
  alreadyRefundedPaise?: number;
  freeCancelHours: number;
}

export interface RefundDecision {
  eligible: boolean;
  /** Amount to refund now, in paise. 0 when nothing is eligible. */
  refundPaise: number;
  reason: RefundReason;
}

const MS_PER_HOUR = 3_600_000;

/**
 * Decides a customer-cancellation refund.
 *
 * Full refund of the remaining paid amount when the cancellation happens at
 * or before `startsAt - freeCancelHours`; nothing outside that window. An
 * unparseable start or `now` fails closed (no refund), because money must never
 * move on a bad timestamp.
 */
export function decideRefund(input: RefundDecisionInput): RefundDecision {
  const nowMs = input.now.getTime();
  const startsMs =
    input.startsAt instanceof Date ? input.startsAt.getTime() : Date.parse(input.startsAt);

  if (!Number.isFinite(nowMs) || !Number.isFinite(startsMs)) {
    return { eligible: false, refundPaise: 0, reason: "invalid_time" };
  }

  const remaining = Math.max(0, toPaise(input.paidPaise) - toPaise(input.alreadyRefundedPaise));

  if (remaining === 0) {
    return { eligible: false, refundPaise: 0, reason: "nothing_paid" };
  }

  const hours = Number.isFinite(input.freeCancelHours) ? Math.max(0, input.freeCancelHours) : 0;
  const cutoffMs = startsMs - hours * MS_PER_HOUR;

  if (nowMs <= cutoffMs) {
    return { eligible: true, refundPaise: remaining, reason: "free_cancel_window" };
  }

  return { eligible: false, refundPaise: 0, reason: "outside_cancel_window" };
}

/** One line on a receipt. Charges are positive; a discount is a `discount` line. */
export interface ReceiptLine {
  label: string;
  kind: "service" | "product" | "discount" | "other";
  amountPaise: number;
}

/** One payment row that contributes to a receipt. */
export interface ReceiptPayment {
  amountPaise: number;
  status: PaymentStatus;
  /** Refunded amount for this payment, in paise (default 0). */
  refundedPaise?: number;
}

export interface ReceiptTotals {
  /** Sum of service, product and other lines, in paise. */
  chargesPaise: number;
  /** Sum of discount lines (absolute), in paise. */
  discountsPaise: number;
  /** What the customer owes for the visit: charges minus discounts. */
  totalPaise: number;
  /** Captured money across all payments, in paise. */
  paidPaise: number;
  /** Refunded money (clamped to what was paid), in paise. */
  refundedPaise: number;
  /** paid minus refunded. */
  netPaidPaise: number;
  /** What is still owed: total minus net paid, never negative. */
  balanceDuePaise: number;
}

/**
 * Totals a receipt from integer paise. A `refunded` payment is not double
 * counted: it still counts as paid and its refund is subtracted once.
 */
export function receiptTotals(input: {
  lines: readonly ReceiptLine[];
  payments: readonly ReceiptPayment[];
}): ReceiptTotals {
  let charges = 0;
  let discounts = 0;

  for (const line of input.lines) {
    const amount = toPaise(line.amountPaise);

    if (line.kind === "discount") {
      discounts += amount;
    } else {
      charges += amount;
    }
  }

  let paid = 0;
  let refunded = 0;

  for (const payment of input.payments) {
    if (!isPaidStatus(payment.status)) {
      continue;
    }

    const amount = toPaise(payment.amountPaise);

    paid += amount;
    refunded += Math.min(amount, toPaise(payment.refundedPaise));
  }

  const total = Math.max(0, charges - discounts);
  const netPaid = Math.max(0, paid - refunded);

  return {
    chargesPaise: charges,
    discountsPaise: discounts,
    totalPaise: total,
    paidPaise: paid,
    refundedPaise: refunded,
    netPaidPaise: netPaid,
    balanceDuePaise: Math.max(0, total - netPaid),
  };
}
