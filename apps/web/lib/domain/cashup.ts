/**
 * A14 daily cash-up (Phase 6 T6).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md §4): no
 * clock reads, no network and no database. The day window, the stored payment
 * and refund rows and the day's appointments are all inputs.
 *
 * ## What a cash-up is
 *
 * The money that moved during one shop day, in integer paise:
 *
 * - a payment counts when its status means money was received
 *   (`isPaidStatus`) and it was captured (or, for an old row without a capture
 *   stamp, created) inside the day window;
 * - a refund counts when the provider processed it inside the window; a
 *   pending refund is shown as pending but never subtracted;
 * - the net is captured minus refunded.
 *
 * Totals are grouped by payment method (cash, UPI, card, other, unknown) and
 * by barber (the appointment's staff). Amounts are summed as integers: no
 * rupee conversion and no floating point ever touches a total.
 *
 * ## Unpaid list
 *
 * An appointment of the day with an outstanding balance: the price snapshot
 * minus the net money received for it (all payments of that appointment, not
 * only today's, minus processed refunds). Completed appointments are included
 * on purpose: a customer who left without paying is exactly what the cash-up
 * must not hide. Cancelled, no-show and expired appointments are excluded.
 */

import { isPaidStatus, type PaymentStatus } from "./payments";

/** Method buckets a cash-up reports, in display order. */
export const CASH_UP_METHODS = ["cash", "upi", "card", "other", "unknown"] as const;

export type MethodBucket = (typeof CASH_UP_METHODS)[number];

/**
 * Maps a stored payment method to a cash-up bucket. `razorpay` is the provider,
 * not a method, so it joins `other`; a missing or unrecognised value is
 * `unknown` rather than a guess.
 */
export function methodBucket(method: string | null | undefined): MethodBucket {
  switch ((method ?? "").trim().toLowerCase()) {
    case "cash":
      return "cash";
    case "upi":
      return "upi";
    case "card":
      return "card";
    case "razorpay":
    case "other":
      return "other";
    default:
      return "unknown";
  }
}

/**
 * Appointment statuses whose balance still matters for the day's cash-up.
 * `completed` is included: the service is done but the money may not be.
 */
export const OUTSTANDING_APPOINTMENT_STATUSES = [
  "confirmed",
  "checked_in",
  "in_service",
  "completed",
] as const;

export interface CashUpPayment {
  /** Needed when a payment is received on a different day from its visit. */
  appointmentStaffId?: string | null;
  id: string;
  appointmentId: string | null;
  amountPaise: number;
  status: PaymentStatus;
  method: string | null;
  capturedAt: string | null;
  createdAt: string;
}

export interface CashUpRefund {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
  processedAt: string | null;
  createdAt: string;
}

export interface CashUpAppointment {
  id: string;
  staffId: string;
  status: string;
  pricePaise: number;
  /** ISO instant of the appointment start, for ordering the unpaid list. */
  startsAt: string;
}

export interface CashUpInput {
  /** Inclusive start of the shop day, ISO UTC. */
  fromIso: string;
  /** Exclusive end of the shop day, ISO UTC. */
  toIso: string;
  /**
   * The day's payments plus every payment a refund points at and every
   * payment of the day's appointments (the unpaid balance needs them).
   */
  payments: readonly CashUpPayment[];
  refunds: readonly CashUpRefund[];
  appointments: readonly CashUpAppointment[];
}

export interface CashUpTotals {
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
}

export interface CashUpMethodTotal extends CashUpTotals {
  method: MethodBucket;
}

export interface CashUpStaffTotal extends CashUpTotals {
  /** null: a payment without an appointment (product sale, walk-in). */
  staffId: string | null;
}

export interface CashUpUnpaid {
  appointmentId: string;
  staffId: string;
  startsAt: string;
  status: string;
  pricePaise: number;
  paidPaise: number;
  balancePaise: number;
}

export interface CashUpSummary {
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
  byMethod: CashUpMethodTotal[];
  byStaff: CashUpStaffTotal[];
  unpaid: CashUpUnpaid[];
  counts: {
    /** Paid payments counted in the day window. */
    paymentsCounted: number;
    /** Processed refunds counted in the day window. */
    refundsCounted: number;
    /** Pending refunds in the window, in paise: shown, never subtracted. */
    pendingRefundsPaise: number;
    unpaidCount: number;
  };
}

function toPaise(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function inWindow(instant: string | null, fromMs: number, toMs: number): boolean {
  if (instant === null) {
    return false;
  }

  const ms = Date.parse(instant);

  return Number.isFinite(ms) && ms >= fromMs && ms < toMs;
}

function emptyTotals(): CashUpTotals {
  return { capturedPaise: 0, refundedPaise: 0, netPaise: 0 };
}

function addCaptured(totals: CashUpTotals, amountPaise: number): void {
  totals.capturedPaise += amountPaise;
  totals.netPaise = totals.capturedPaise - totals.refundedPaise;
}

function addRefunded(totals: CashUpTotals, amountPaise: number): void {
  totals.refundedPaise += amountPaise;
  totals.netPaise = totals.capturedPaise - totals.refundedPaise;
}

/**
 * Summarises one day of money movement. An unparseable window returns an
 * empty summary (never NaN totals): the caller shows an error instead.
 */
export function summariseCashUp(input: CashUpInput): CashUpSummary {
  const fromMs = Date.parse(input.fromIso);
  const toMs = Date.parse(input.toIso);

  const methodTotals = new Map<MethodBucket, CashUpTotals>(
    CASH_UP_METHODS.map((method) => [method, emptyTotals()]),
  );
  const staffTotals = new Map<string | null, CashUpTotals>();
  const paymentById = new Map(input.payments.map((payment) => [payment.id, payment] as const));
  const staffByAppointment = new Map(
    input.appointments.map((appointment) => [appointment.id, appointment.staffId] as const),
  );

  const summary: CashUpSummary = {
    capturedPaise: 0,
    refundedPaise: 0,
    netPaise: 0,
    byMethod: [],
    byStaff: [],
    unpaid: [],
    counts: { paymentsCounted: 0, refundsCounted: 0, pendingRefundsPaise: 0, unpaidCount: 0 },
  };

  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    summary.byMethod = CASH_UP_METHODS.map((method) => ({ method, ...emptyTotals() }));

    return summary;
  }

  const totalsIn = (
    map: Map<string | MethodBucket | null, CashUpTotals>,
    key: string | MethodBucket | null,
  ): CashUpTotals => {
    const existing = map.get(key);

    if (existing !== undefined) {
      return existing;
    }

    const created = emptyTotals();

    map.set(key, created);

    return created;
  };

  for (const payment of input.payments) {
    if (
      !isPaidStatus(payment.status) ||
      !inWindow(payment.capturedAt ?? payment.createdAt, fromMs, toMs)
    ) {
      continue;
    }

    const amount = toPaise(payment.amountPaise);
    const method = methodBucket(payment.method);
    const staffId =
      payment.appointmentId === null
        ? null
        : (staffByAppointment.get(payment.appointmentId) ?? payment.appointmentStaffId ?? null);

    addCaptured(totalsIn(methodTotals, method), amount);
    addCaptured(totalsIn(staffTotals, staffId), amount);
    addCaptured(summary, amount);
    summary.counts.paymentsCounted += 1;
  }

  for (const refund of input.refunds) {
    if (
      refund.status !== "processed" ||
      !inWindow(refund.processedAt ?? refund.createdAt, fromMs, toMs)
    ) {
      continue;
    }

    const amount = toPaise(refund.amountPaise);
    const parent = paymentById.get(refund.paymentId);
    const method = methodBucket(parent?.method ?? null);
    const staffId =
      parent?.appointmentId === undefined || parent.appointmentId === null
        ? null
        : (staffByAppointment.get(parent.appointmentId) ?? parent.appointmentStaffId ?? null);

    addRefunded(totalsIn(methodTotals, method), amount);
    addRefunded(totalsIn(staffTotals, staffId), amount);
    addRefunded(summary, amount);
    summary.counts.refundsCounted += 1;
  }

  for (const refund of input.refunds) {
    if (refund.status === "pending" && inWindow(refund.createdAt, fromMs, toMs)) {
      summary.counts.pendingRefundsPaise += toPaise(refund.amountPaise);
    }
  }

  // -- Unpaid balances ------------------------------------------------------
  const paidByAppointment = new Map<string, number>();

  for (const payment of input.payments) {
    if (payment.appointmentId === null || !isPaidStatus(payment.status)) {
      continue;
    }

    paidByAppointment.set(
      payment.appointmentId,
      (paidByAppointment.get(payment.appointmentId) ?? 0) + toPaise(payment.amountPaise),
    );
  }

  for (const refund of input.refunds) {
    const parent = paymentById.get(refund.paymentId);

    if (
      refund.status !== "processed" ||
      parent?.appointmentId === undefined ||
      parent.appointmentId === null
    ) {
      continue;
    }

    paidByAppointment.set(
      parent.appointmentId,
      (paidByAppointment.get(parent.appointmentId) ?? 0) - toPaise(refund.amountPaise),
    );
  }

  const outstanding = new Set<string>(OUTSTANDING_APPOINTMENT_STATUSES);

  summary.unpaid = input.appointments
    .filter((appointment) => outstanding.has(appointment.status))
    .map((appointment) => {
      const price = toPaise(appointment.pricePaise);
      const paid = Math.max(0, paidByAppointment.get(appointment.id) ?? 0);

      return {
        appointmentId: appointment.id,
        staffId: appointment.staffId,
        startsAt: appointment.startsAt,
        status: appointment.status,
        pricePaise: price,
        paidPaise: paid,
        balancePaise: Math.max(0, price - paid),
      };
    })
    .filter((row) => row.balancePaise > 0)
    .sort(
      (left, right) =>
        left.startsAt.localeCompare(right.startsAt) ||
        left.appointmentId.localeCompare(right.appointmentId),
    );

  summary.counts.unpaidCount = summary.unpaid.length;

  // -- Deterministic output -------------------------------------------------
  summary.byMethod = CASH_UP_METHODS.map((method) => ({
    method,
    ...(methodTotals.get(method) ?? emptyTotals()),
  }));
  summary.byStaff = [...staffTotals.entries()]
    .map(([staffId, totals]) => ({ staffId, ...totals }))
    .sort(
      (left, right) =>
        right.netPaise - left.netPaise ||
        right.capturedPaise - left.capturedPaise ||
        (left.staffId ?? "").localeCompare(right.staffId ?? ""),
    );

  return summary;
}
