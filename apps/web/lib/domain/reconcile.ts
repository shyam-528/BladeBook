/**
 * Daily payment reconciliation (Phase 4, T5).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md §4): no
 * clock reads, no network and no database. The provider's records, our stored
 * rows and the report generation time are all inputs.
 *
 * ## What it does
 *
 * Compares one shop day of provider payment and refund records with the
 * matching local rows and classifies every record as:
 *
 * - `matched`: same amount (and, for payments, the same refunded total) and a
 *   compatible status;
 * - `amount_mismatch`: the amounts differ, or the refunded total does;
 * - `status_mismatch`: the amounts agree but the statuses are incompatible
 *   (for example the provider captured while we still show an open payment);
 * - `missing_locally`: the provider has a record we do not;
 * - `missing_remotely`: we have a record the provider does not list.
 *
 * ## What it never does
 *
 * It never mutates a payment or a refund. Each finding carries a conservative
 * `proposedAction` for a human: `check_webhook_delivery` when a signature
 * verified webhook may have been missed (the only safe way to apply a payment
 * is the webhook), `review` for anything that needs a person, `none` when the
 * record reconciles. Applying those actions is out of scope.
 *
 * ## Money and statuses
 *
 * All amounts are integer paise and compared with `===`; nothing is formatted
 * or converted to rupees. Provider statuses are normalised by the adapter; a
 * `captured` payment whose refunded amount equals its amount is treated as
 * `refunded`, and a partially refunded one as `partially_refunded`, so a
 * payment-level status and its refund rows cannot disagree silently.
 *
 * ## Boundaries
 *
 * `day` is a calendar day in the shop's time zone; `dayWindowUtc` turns it
 * into the `[from, to)` instants the provider lists and the database queries
 * use. A record created at midnight belongs to exactly one day.
 */

import { isPaidStatus, type PaymentStatus } from "./payments";

// ---------------------------------------------------------------------------
// Day window (pure, Intl-based, no dependency)
// ---------------------------------------------------------------------------

export interface DayWindow {
  /** Inclusive start instant. */
  from: Date;
  /** Exclusive end instant. */
  to: Date;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const dayFormatters = new Map<string, Intl.DateTimeFormat | null>();

function dayFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = dayFormatters.get(timeZone);

  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.DateTimeFormat | null = null;

  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    // Invalid IANA zone name: there is no window to compute.
    formatter = null;
  }

  dayFormatters.set(timeZone, formatter);

  return formatter;
}

function zonedParts(instant: Date, timeZone: string): ZonedParts | null {
  const formatter = dayFormatter(timeZone);

  if (formatter === null || !Number.isFinite(instant.getTime())) {
    return null;
  }

  const values = new Map<string, number>();

  for (const part of formatter.formatToParts(instant)) {
    const value = Number(part.value);

    if (part.type !== "literal" && Number.isFinite(value)) {
      values.set(part.type, value);
    }
  }

  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  const hour = values.get("hour");
  const minute = values.get("minute");
  const second = values.get("second");

  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return null;
  }

  // Some engines report midnight as 24 even with h23; normalise defensively.
  return { year, month, day, hour: hour === 24 ? 0 : hour, minute, second };
}

/** A real calendar date, `YYYY-MM-DD` (2026-02-30 is rejected). */
export function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/** The next calendar day key, or null when the input is not a real date. */
export function nextDayKey(day: string): string | null {
  if (!isDayKey(day)) {
    return null;
  }

  const [year = 0, month = 0, date = 0] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + 1));

  return next.toISOString().slice(0, 10);
}

/**
 * Resolves local midnight to a UTC instant by measuring the zone offset and
 * correcting, like `lib/domain/slots.ts`. Returns null for an invalid zone or
 * a midnight that does not exist (a DST gap; Asia/Kolkata never has one).
 */
function zonedMidnightMs(day: string, timeZone: string): number | null {
  const [year = 0, month = 0, date = 0] = day.split("-").map(Number);
  const target = Date.UTC(year, month - 1, date);

  let guess = target;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(guess), timeZone);

    if (parts === null) {
      return null;
    }

    const observed = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const difference = target - observed;

    if (difference === 0) {
      return guess;
    }

    guess += difference;
  }

  return null;
}

/**
 * The UTC window of one shop day: `[from, to)` for `YYYY-MM-DD` in `timeZone`.
 * Null for an invalid day or zone, so callers answer 400 instead of guessing.
 */
export function dayWindowUtc(day: string, timeZone: string): DayWindow | null {
  const next = nextDayKey(day);

  if (next === null) {
    return null;
  }

  const from = zonedMidnightMs(day, timeZone);
  const to = zonedMidnightMs(next, timeZone);

  if (from === null || to === null || to <= from) {
    return null;
  }

  return { from: new Date(from), to: new Date(to) };
}

// ---------------------------------------------------------------------------
// Input lines (structural, so the adapters and data rows fit without imports)
// ---------------------------------------------------------------------------

/** One payment as the provider lists it (see ProviderPaymentRecord). */
export interface ProviderPaymentLine {
  providerPaymentId: string;
  amountPaise: number;
  amountRefundedPaise: number;
  /** Normalised provider status. */
  status: string;
  createdAt: string;
  orderId?: string | null;
  linkId?: string | null;
}

/** One refund as the provider lists it (see ProviderRefundRecord). */
export interface ProviderRefundLine {
  providerRefundId: string;
  /** The parent provider payment (`pay_...`). */
  providerPaymentId: string;
  amountPaise: number;
  status: string;
  createdAt: string;
}

/** One stored payment row for the day. */
export interface LocalPaymentLine {
  id: string;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  providerLinkId: string | null;
  amountPaise: number;
  status: PaymentStatus;
  createdAt: string;
}

/** One stored refund row for the day. */
export interface LocalRefundLine {
  id: string;
  /** The local payment id. */
  paymentId: string;
  providerRefundId: string | null;
  amountPaise: number;
  /** `pending`, `processed` or `failed`. */
  status: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export type ReconcileKind =
  "matched" | "amount_mismatch" | "status_mismatch" | "missing_locally" | "missing_remotely";

/** Conservative next step for a human; nothing is executed. */
export type ProposedAction = "none" | "review" | "check_webhook_delivery";

/** Which money fields differ; empty when matched. */
export type ReconcileDifference = "amount" | "refunded" | "status";

export interface PaymentReconciliation {
  kind: ReconcileKind;
  providerPaymentId: string | null;
  localPaymentId: string | null;
  providerAmountPaise: number | null;
  localAmountPaise: number | null;
  providerRefundedPaise: number | null;
  localRefundedPaise: number | null;
  providerStatus: string | null;
  localStatus: PaymentStatus | null;
  differences: ReconcileDifference[];
  proposedAction: ProposedAction;
  /** Short explanation for the report; never contains secrets. */
  detail: string;
}

export interface RefundReconciliation {
  kind: ReconcileKind;
  providerRefundId: string | null;
  localRefundId: string | null;
  /** The parent provider payment id, when known. */
  providerPaymentId: string | null;
  /** The parent local payment id, when known. */
  localPaymentId: string | null;
  providerAmountPaise: number | null;
  localAmountPaise: number | null;
  providerStatus: string | null;
  localStatus: string | null;
  differences: ReconcileDifference[];
  proposedAction: ProposedAction;
  detail: string;
}

export interface ReconciliationCounts {
  paymentsChecked: number;
  paymentsMatched: number;
  paymentAmountMismatch: number;
  paymentStatusMismatch: number;
  paymentsMissingLocally: number;
  paymentsMissingRemotely: number;
  refundsChecked: number;
  refundsMatched: number;
  refundAmountMismatch: number;
  refundStatusMismatch: number;
  refundsMissingLocally: number;
  refundsMissingRemotely: number;
  /** Local open payments with no provider payment yet: expected, not a finding. */
  paymentsAwaitingProvider: number;
  /** Local pending refunds with no provider refund id yet: in flight. */
  refundsAwaitingProvider: number;
}

export interface ReconciliationTotals {
  /** Provider payment amounts whose effective status is paid. */
  providerCapturedPaise: number;
  /** Local payment amounts whose status is paid. */
  localCapturedPaise: number;
  /** Provider-reported refunded amounts. */
  providerRefundedPaise: number;
  /** Local refunds in `processed`. */
  localRefundedPaise: number;
}

export interface ReconciliationReport {
  /** `YYYY-MM-DD` in the shop's time zone. */
  day: string;
  timeZone: string;
  provider: string;
  /** ISO instant the report was generated. */
  generatedAt: string;
  counts: ReconciliationCounts;
  payments: PaymentReconciliation[];
  refunds: RefundReconciliation[];
  totals: ReconciliationTotals;
  /** True when no finding needs a human. */
  balanced: boolean;
}

export interface ReconcileInput {
  day: string;
  timeZone: string;
  provider: string;
  generatedAt: string;
  providerPayments: readonly ProviderPaymentLine[];
  providerRefunds: readonly ProviderRefundLine[];
  localPayments: readonly LocalPaymentLine[];
  localRefunds: readonly LocalRefundLine[];
}

// ---------------------------------------------------------------------------
// Classification rules
// ---------------------------------------------------------------------------

const OPEN_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  "created",
  "pending",
  "authorized",
]);

const PROVIDER_PAID_STATUSES: ReadonlySet<string> = new Set([
  "captured",
  "partially_refunded",
  "refunded",
]);

/**
 * Local status -> provider statuses that mean the same thing. Open states are
 * deliberately a little loose (a provider `authorized` may still be `pending`
 * here); anything else must agree exactly or be reported.
 */
const PAYMENT_STATUS_COMPATIBILITY: Readonly<Record<PaymentStatus, readonly string[]>> = {
  created: ["created"],
  pending: ["created", "pending", "authorized"],
  authorized: ["authorized", "pending"],
  captured: ["captured"],
  partially_refunded: ["partially_refunded"],
  refunded: ["refunded"],
  failed: ["failed"],
  cancelled: ["cancelled"],
};

function normaliseLocalRefundStatus(value: string): "pending" | "processed" | "failed" {
  return value === "processed" ? "processed" : value === "failed" ? "failed" : "pending";
}

function normaliseProviderRefundStatus(value: string): "pending" | "processed" | "failed" {
  return value === "processed" ? "processed" : value === "failed" ? "failed" : "pending";
}

/**
 * The status a provider payment really represents once its refunded amount is
 * taken into account: Razorpay keeps `captured` with `amount_refunded` set.
 */
function effectiveProviderStatus(
  status: string,
  amountPaise: number,
  refundedPaise: number,
): string {
  if (status === "captured") {
    if (amountPaise > 0 && refundedPaise >= amountPaise) {
      return "refunded";
    }

    if (refundedPaise > 0) {
      return "partially_refunded";
    }
  }

  return status;
}

function isCompatiblePaymentStatus(local: PaymentStatus, effectiveProvider: string): boolean {
  return PAYMENT_STATUS_COMPATIBILITY[local].includes(effectiveProvider);
}

function paymentAction(
  kind: ReconcileKind,
  providerStatus: string | null,
  localStatus: PaymentStatus | null,
): ProposedAction {
  if (kind === "matched") {
    return "none";
  }

  const providerPaid = providerStatus !== null && PROVIDER_PAID_STATUSES.has(providerStatus);

  if (kind === "missing_locally") {
    return providerPaid ? "check_webhook_delivery" : "review";
  }

  if (kind === "status_mismatch") {
    return providerPaid && (localStatus === null || !isPaidStatus(localStatus))
      ? "check_webhook_delivery"
      : "review";
  }

  return "review";
}

function refundAction(kind: ReconcileKind, providerStatus: string | null): ProposedAction {
  if (kind === "matched") {
    return "none";
  }

  if (providerStatus === "processed" && kind !== "amount_mismatch") {
    return "check_webhook_delivery";
  }

  return "review";
}

function toPaise(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/** Compares one shop day of provider records with stored rows (read-only). */
export function reconcilePayments(input: ReconcileInput): ReconciliationReport {
  const providerPayments = [...input.providerPayments].sort((left, right) =>
    left.providerPaymentId.localeCompare(right.providerPaymentId),
  );
  const providerRefunds = [...input.providerRefunds].sort((left, right) =>
    left.providerRefundId.localeCompare(right.providerRefundId),
  );
  const localPayments = [...input.localPayments].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
  );
  const localRefunds = [...input.localRefunds].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
  );

  // Processed local refunds per payment: the amount the provider should report.
  const processedRefundPaise = new Map<string, number>();

  for (const refund of localRefunds) {
    if (normaliseLocalRefundStatus(refund.status) === "processed") {
      processedRefundPaise.set(
        refund.paymentId,
        (processedRefundPaise.get(refund.paymentId) ?? 0) + toPaise(refund.amountPaise),
      );
    }
  }

  const paymentFindings: PaymentReconciliation[] = [];
  const refundFindings: RefundReconciliation[] = [];
  const counts: ReconciliationCounts = {
    paymentsChecked: 0,
    paymentsMatched: 0,
    paymentAmountMismatch: 0,
    paymentStatusMismatch: 0,
    paymentsMissingLocally: 0,
    paymentsMissingRemotely: 0,
    refundsChecked: 0,
    refundsMatched: 0,
    refundAmountMismatch: 0,
    refundStatusMismatch: 0,
    refundsMissingLocally: 0,
    refundsMissingRemotely: 0,
    paymentsAwaitingProvider: 0,
    refundsAwaitingProvider: 0,
  };

  // -- Payments -------------------------------------------------------------

  const localByProviderPayment = new Map<string, LocalPaymentLine>();
  const localByOrder = new Map<string, LocalPaymentLine>();

  for (const local of localPayments) {
    if (local.providerPaymentId !== null && !localByProviderPayment.has(local.providerPaymentId)) {
      localByProviderPayment.set(local.providerPaymentId, local);
    }

    if (local.providerOrderId !== null && !localByOrder.has(local.providerOrderId)) {
      localByOrder.set(local.providerOrderId, local);
    }
  }

  const matchedLocalPayments = new Set<string>();

  for (const providerPayment of providerPayments) {
    const byId = localByProviderPayment.get(providerPayment.providerPaymentId);
    const byOrder =
      providerPayment.orderId === undefined || providerPayment.orderId === null
        ? undefined
        : localByOrder.get(providerPayment.orderId);
    const local = byId ?? byOrder;

    if (local === undefined) {
      counts.paymentsChecked += 1;
      counts.paymentsMissingLocally += 1;
      paymentFindings.push({
        kind: "missing_locally",
        providerPaymentId: providerPayment.providerPaymentId,
        localPaymentId: null,
        providerAmountPaise: providerPayment.amountPaise,
        localAmountPaise: null,
        providerRefundedPaise: providerPayment.amountRefundedPaise,
        localRefundedPaise: null,
        providerStatus: providerPayment.status,
        localStatus: null,
        differences: [],
        proposedAction: paymentAction("missing_locally", providerPayment.status, null),
        detail: "The provider has this payment but no local row matches it.",
      });
      continue;
    }

    if (matchedLocalPayments.has(local.id)) {
      counts.paymentsChecked += 1;
      counts.paymentsMissingLocally += 1;
      paymentFindings.push({
        kind: "missing_locally",
        providerPaymentId: providerPayment.providerPaymentId,
        localPaymentId: null,
        providerAmountPaise: providerPayment.amountPaise,
        localAmountPaise: null,
        providerRefundedPaise: providerPayment.amountRefundedPaise,
        localRefundedPaise: null,
        providerStatus: providerPayment.status,
        localStatus: null,
        differences: [],
        proposedAction: "review",
        detail: "The provider payment maps to a local payment already matched by another record.",
      });
      continue;
    }

    matchedLocalPayments.add(local.id);
    counts.paymentsChecked += 1;

    const localRefunded = processedRefundPaise.get(local.id) ?? 0;
    const effective = effectiveProviderStatus(
      providerPayment.status,
      providerPayment.amountPaise,
      providerPayment.amountRefundedPaise,
    );
    const amountDiffers = toPaise(providerPayment.amountPaise) !== toPaise(local.amountPaise);
    const refundedDiffers = toPaise(providerPayment.amountRefundedPaise) !== localRefunded;
    const statusCompatible = isCompatiblePaymentStatus(local.status, effective);
    const differences: ReconcileDifference[] = [];

    if (amountDiffers) differences.push("amount");
    if (refundedDiffers) differences.push("refunded");
    if (!statusCompatible) differences.push("status");

    const kind: ReconcileKind =
      amountDiffers || refundedDiffers
        ? "amount_mismatch"
        : statusCompatible
          ? "matched"
          : "status_mismatch";

    if (kind === "matched") counts.paymentsMatched += 1;
    else if (kind === "amount_mismatch") counts.paymentAmountMismatch += 1;
    else if (kind === "status_mismatch") counts.paymentStatusMismatch += 1;

    paymentFindings.push({
      kind,
      providerPaymentId: providerPayment.providerPaymentId,
      localPaymentId: local.id,
      providerAmountPaise: providerPayment.amountPaise,
      localAmountPaise: local.amountPaise,
      providerRefundedPaise: providerPayment.amountRefundedPaise,
      localRefundedPaise: localRefunded,
      providerStatus: effective,
      localStatus: local.status,
      differences,
      proposedAction: paymentAction(kind, effective, local.status),
      detail:
        kind === "matched"
          ? "The provider and the stored payment agree."
          : kind === "amount_mismatch"
            ? "The provider and the stored payment disagree on an amount."
            : "The provider and the stored payment disagree on the status.",
    });
  }

  for (const local of localPayments) {
    if (matchedLocalPayments.has(local.id)) {
      continue;
    }

    const localRefunded = processedRefundPaise.get(local.id) ?? 0;

    if (local.providerPaymentId === null && OPEN_PAYMENT_STATUSES.has(local.status)) {
      // A link or order that nobody has paid yet: expected, not a finding.
      counts.paymentsAwaitingProvider += 1;
      continue;
    }

    counts.paymentsChecked += 1;
    counts.paymentsMissingRemotely += 1;
    paymentFindings.push({
      kind: "missing_remotely",
      providerPaymentId: local.providerPaymentId,
      localPaymentId: local.id,
      providerAmountPaise: null,
      localAmountPaise: local.amountPaise,
      providerRefundedPaise: null,
      localRefundedPaise: localRefunded,
      providerStatus: null,
      localStatus: local.status,
      differences: [],
      proposedAction: "review",
      detail: "A stored payment has no provider record for this day.",
    });
  }

  // -- Refunds --------------------------------------------------------------

  const localByProviderRefund = new Map<string, LocalRefundLine>();

  for (const local of localRefunds) {
    if (local.providerRefundId !== null && !localByProviderRefund.has(local.providerRefundId)) {
      localByProviderRefund.set(local.providerRefundId, local);
    }
  }

  const matchedLocalRefunds = new Set<string>();

  for (const providerRefund of providerRefunds) {
    const local = localByProviderRefund.get(providerRefund.providerRefundId);

    counts.refundsChecked += 1;

    if (local === undefined) {
      counts.refundsMissingLocally += 1;
      refundFindings.push({
        kind: "missing_locally",
        providerRefundId: providerRefund.providerRefundId,
        localRefundId: null,
        providerPaymentId: providerRefund.providerPaymentId,
        localPaymentId: null,
        providerAmountPaise: providerRefund.amountPaise,
        localAmountPaise: null,
        providerStatus: normaliseProviderRefundStatus(providerRefund.status),
        localStatus: null,
        differences: [],
        proposedAction: refundAction(
          "missing_locally",
          normaliseProviderRefundStatus(providerRefund.status),
        ),
        detail: "The provider has this refund but no local row matches it.",
      });
      continue;
    }

    matchedLocalRefunds.add(local.id);

    const providerStatus = normaliseProviderRefundStatus(providerRefund.status);
    const localStatus = normaliseLocalRefundStatus(local.status);
    const amountDiffers = toPaise(providerRefund.amountPaise) !== toPaise(local.amountPaise);
    const statusCompatible = providerStatus === localStatus;
    const differences: ReconcileDifference[] = [];

    if (amountDiffers) differences.push("amount");
    if (!statusCompatible) differences.push("status");

    const kind: ReconcileKind = amountDiffers
      ? "amount_mismatch"
      : statusCompatible
        ? "matched"
        : "status_mismatch";

    if (kind === "matched") counts.refundsMatched += 1;
    else if (kind === "amount_mismatch") counts.refundAmountMismatch += 1;
    else counts.refundStatusMismatch += 1;

    refundFindings.push({
      kind,
      providerRefundId: providerRefund.providerRefundId,
      localRefundId: local.id,
      providerPaymentId: providerRefund.providerPaymentId,
      localPaymentId: local.paymentId,
      providerAmountPaise: providerRefund.amountPaise,
      localAmountPaise: local.amountPaise,
      providerStatus,
      localStatus,
      differences,
      proposedAction: refundAction(kind, providerStatus),
      detail:
        kind === "matched"
          ? "The provider and the stored refund agree."
          : kind === "amount_mismatch"
            ? "The provider and the stored refund disagree on the amount."
            : "The provider and the stored refund disagree on the status.",
    });
  }

  for (const local of localRefunds) {
    if (matchedLocalRefunds.has(local.id)) {
      continue;
    }

    if (local.providerRefundId === null && normaliseLocalRefundStatus(local.status) === "pending") {
      // Stored intent, provider call not finished yet: retried, not a finding.
      counts.refundsAwaitingProvider += 1;
      continue;
    }

    counts.refundsChecked += 1;
    counts.refundsMissingRemotely += 1;
    refundFindings.push({
      kind: "missing_remotely",
      providerRefundId: local.providerRefundId,
      localRefundId: local.id,
      providerPaymentId: null,
      localPaymentId: local.paymentId,
      providerAmountPaise: null,
      localAmountPaise: local.amountPaise,
      providerStatus: null,
      localStatus: normaliseLocalRefundStatus(local.status),
      differences: [],
      proposedAction: "review",
      detail: "A stored refund has no provider record for this day.",
    });
  }

  // -- Totals ---------------------------------------------------------------

  const totals: ReconciliationTotals = {
    providerCapturedPaise: 0,
    localCapturedPaise: 0,
    providerRefundedPaise: 0,
    localRefundedPaise: 0,
  };

  for (const providerPayment of providerPayments) {
    const effective = effectiveProviderStatus(
      providerPayment.status,
      providerPayment.amountPaise,
      providerPayment.amountRefundedPaise,
    );

    if (PROVIDER_PAID_STATUSES.has(effective)) {
      totals.providerCapturedPaise += toPaise(providerPayment.amountPaise);
    }

    totals.providerRefundedPaise += toPaise(providerPayment.amountRefundedPaise);
  }

  for (const local of localPayments) {
    if (isPaidStatus(local.status)) {
      totals.localCapturedPaise += toPaise(local.amountPaise);
    }
  }

  for (const refund of localRefunds) {
    if (normaliseLocalRefundStatus(refund.status) === "processed") {
      totals.localRefundedPaise += toPaise(refund.amountPaise);
    }
  }

  const balanced = [
    counts.paymentAmountMismatch,
    counts.paymentStatusMismatch,
    counts.paymentsMissingLocally,
    counts.paymentsMissingRemotely,
    counts.refundAmountMismatch,
    counts.refundStatusMismatch,
    counts.refundsMissingLocally,
    counts.refundsMissingRemotely,
  ].every((value) => value === 0);

  return {
    day: input.day,
    timeZone: input.timeZone,
    provider: input.provider,
    generatedAt: input.generatedAt,
    counts,
    payments: paymentFindings,
    refunds: refundFindings,
    totals,
    balanced,
  };
}
