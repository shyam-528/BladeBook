import {
  findLatestAuditLog,
  getBookingSettings,
  insertAuditLog,
  type AuditLogRecord,
} from "@/lib/data/booking";
import { findAutomationRuleByCode } from "@/lib/data/outbox";
import { listPaymentsForReconciliation, listRefundsForReconciliation } from "@/lib/data/payments";
import { addDays, localDateKey } from "@/lib/datetime";
import {
  dayWindowUtc,
  isDayKey,
  reconcilePayments,
  type ReconciliationReport,
} from "@/lib/domain/reconcile";
import { selectPaymentProvider } from "@/lib/integrations/payments";
import {
  isPaymentProviderError,
  type PaymentProvider,
  type ProviderPaymentRecord,
  type ProviderRefundRecord,
} from "@/lib/integrations/payments/types";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Daily payment reconciliation job (Phase 4 T5).
 *
 * Reads the shop day from the provider (read-only list endpoints), loads the
 * matching stored rows, runs the pure comparison engine
 * (lib/domain/reconcile.ts) and appends the report to `audit_log` with action
 * `payments.reconcile` and entity id `<day>`.
 *
 * ## Never fixes money
 *
 * Nothing here writes a payment or a refund. The report lists differences and
 * a conservative proposed action; applying one is a human decision (or a
 * future, separately reviewed job).
 *
 * ## Idempotency per day
 *
 * Before computing, the newest stored report for the day is returned as-is
 * (`replayed: true`), so re-running the job without `refresh` never appends a
 * second audit row. `refresh` is the explicit way to compute a new report.
 * A provider failure stores nothing, so a retry after the provider recovers
 * starts clean. Two *concurrent* runs of the same day can still both append:
 * audit_log is append-only and has no unique index on (action, entity), so the
 * scheduler must not overlap runs of the same day.
 *
 * ## A26 system watch
 *
 * A26 belongs to Phase 7. If the day does not balance, the job checks whether
 * an `a26_system_watch` automation exists. It never enqueues an alert today:
 * no rule exists, and even a future rule still needs a defined alert recipient
 * and template payload. The outcome is reported (`alert`) and the audit report
 * is the alert trail until Phase 7.
 */

/** audit_log action of a reconciliation report. */
export const RECONCILE_AUDIT_ACTION = "payments.reconcile";
/** audit_log actor for a secret-authenticated job run. */
export const RECONCILE_ACTOR_ROLE = "job_runner";
/** SPEC §7 A26; not seeded yet (Phase 7 owns it). */
export const A26_RULE_CODE = "a26_system_watch";

export type ReconcileAlertOutcome = "not_needed" | "not_configured" | "skipped";

export interface ReconcilePaymentsInput {
  /** `YYYY-MM-DD` in the shop's time zone; defaults to yesterday. */
  day?: string;
  now: Date;
  /** Ignore an earlier stored report and append a new one. */
  refresh?: boolean;
}

export interface ReconcileRunResult {
  report: ReconciliationReport;
  /** True when an earlier stored report for the day was returned unchanged. */
  replayed: boolean;
  /** Whether an A26 alert was queued (never yet: Phase 7 owns A26). */
  alert: ReconcileAlertOutcome;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The stored report from an audit row, or null when the row is not a report
 * for this day (a partial write or an older shape is recomputed instead).
 */
function storedReport(row: AuditLogRecord | null, day: string): ReconciliationReport | null {
  if (row === null || !isRecord(row.after)) {
    return null;
  }

  const value = row.after;

  if (
    value.day !== day ||
    typeof value.timeZone !== "string" ||
    typeof value.provider !== "string" ||
    typeof value.generatedAt !== "string" ||
    typeof value.balanced !== "boolean" ||
    !isRecord(value.counts) ||
    !isRecord(value.totals) ||
    !Array.isArray(value.payments) ||
    !Array.isArray(value.refunds)
  ) {
    return null;
  }

  return value as unknown as ReconciliationReport;
}

/** Decides the A26 outcome; see the module comment. Never sends anything. */
async function alertOutcome(report: ReconciliationReport): Promise<ReconcileAlertOutcome> {
  if (report.balanced) {
    return "not_needed";
  }

  const rule = await findAutomationRuleByCode(A26_RULE_CODE);

  if (rule.status === "error") {
    return "skipped";
  }

  if (rule.data === null || !rule.data.isEnabled) {
    // Phase 7 seeds A26; until then there is nothing to enqueue for.
    return "not_configured";
  }

  // The rule exists but the alert recipient and payload are Phase 7's. Do not
  // guess them: the audit report is the record.
  return "skipped";
}

function validationError(message: string): ServiceResult<never> {
  return { status: "error", error: serviceError("VALIDATION_ERROR", message, 400) };
}

function unavailable(message: string): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("PAYMENT_UNAVAILABLE", message, 503),
  };
}

function internalError(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}

/**
 * Runs one day of reconciliation. The shop time zone decides the day window;
 * all comparisons are in integer paise on the server.
 */
export async function runPaymentReconciliation(
  input: ReconcilePaymentsInput,
): Promise<ServiceResult<ReconcileRunResult>> {
  const settings = await getBookingSettings();

  if (settings.status === "error") {
    return unavailable("Booking settings are unavailable right now.");
  }

  const timeZone = settings.data.timeZone;
  const day = (input.day ?? "").trim() || addDays(localDateKey(input.now, timeZone), -1);

  if (!isDayKey(day)) {
    return validationError("day must be a real date, YYYY-MM-DD.");
  }

  const window = dayWindowUtc(day, timeZone);

  if (window === null) {
    return validationError(`day cannot be resolved in ${timeZone}.`);
  }

  if (input.refresh !== true) {
    const stored = await findLatestAuditLog(RECONCILE_AUDIT_ACTION, day);

    if (stored.status === "error") {
      return internalError();
    }

    const report = storedReport(stored.data, day);

    if (report !== null) {
      return {
        status: "ok",
        data: { report, replayed: true, alert: report.balanced ? "not_needed" : "skipped" },
      };
    }
  }

  let provider: PaymentProvider;

  try {
    provider = selectPaymentProvider();
  } catch {
    return unavailable("Payments are not configured right now.");
  }

  let providerPayments: ProviderPaymentRecord[];
  let providerRefunds: ProviderRefundRecord[];

  try {
    providerPayments = await provider.listPaymentsForDay(window);
    providerRefunds = await provider.listRefundsForDay(window);
  } catch (error) {
    // Graceful: nothing is stored, so a retry after the provider recovers
    // starts clean. The reason is a typed code, never a provider secret.
    return {
      status: "error",
      error: serviceError(
        "PAYMENT_UNAVAILABLE",
        "The payment provider could not be read; nothing was reconciled.",
        503,
        {
          day,
          providerAvailable: false,
          reason: isPaymentProviderError(error) ? error.code : "unknown",
        },
      ),
    };
  }

  const fromIso = window.from.toISOString();
  const toIso = window.to.toISOString();

  const payments = await listPaymentsForReconciliation({
    fromIso,
    toIso,
    providerPaymentIds: providerPayments.map((payment) => payment.providerPaymentId),
    providerOrderIds: providerPayments
      .map((payment) => payment.orderId)
      .filter((id): id is string => id !== undefined),
  });

  if (payments.status === "error") {
    return internalError();
  }

  // Counter receipts have no corresponding gateway transaction.
  const gatewayPayments = payments.data.filter((row) => row.provider !== "desk");
  const refunds = await listRefundsForReconciliation({
    fromIso,
    toIso,
    paymentIds: gatewayPayments.map((payment) => payment.id),
    providerRefundIds: providerRefunds.map((refund) => refund.providerRefundId),
  });

  if (refunds.status === "error") {
    return internalError();
  }

  const report = reconcilePayments({
    day,
    timeZone,
    provider: provider.name,
    generatedAt: input.now.toISOString(),
    providerPayments,
    providerRefunds,
    localPayments: gatewayPayments.map((payment) => ({
      id: payment.id,
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      providerLinkId: payment.providerLinkId,
      amountPaise: payment.amountPaise,
      status: payment.status,
      createdAt: payment.createdAt,
    })),
    localRefunds: refunds.data.map((refund) => ({
      id: refund.id,
      paymentId: refund.paymentId,
      providerRefundId: refund.providerRefundId,
      amountPaise: refund.amountPaise,
      status: refund.status,
      createdAt: refund.createdAt,
    })),
  });

  const stored = await insertAuditLog({
    action: RECONCILE_AUDIT_ACTION,
    entityTable: "payments",
    entityId: day,
    actorRole: RECONCILE_ACTOR_ROLE,
    after: report,
  });

  if (stored.status === "error") {
    return internalError();
  }

  return {
    status: "ok",
    data: { report, replayed: false, alert: await alertOutcome(report) },
  };
}
