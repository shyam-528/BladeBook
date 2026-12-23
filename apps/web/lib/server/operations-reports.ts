import { recipientKind } from "@/lib/automation/channels";
import { messageKeys, ruleCodeFromDedupeKey } from "@/lib/automation/keys";
import {
  cashUpDueDays,
  failureBucket,
  normaliseFailureCode,
  shopClosingTime,
  weeklyReportWindow,
} from "@/lib/automation/operations";
import { AUTOMATION_RULE } from "@/lib/automation/rules";
import {
  CASH_UP_METHODS,
  summariseCashUp,
  type CashUpSummary,
} from "@/lib/domain/cashup";
import {
  summariseNoShowRate,
  summarisePeakHours,
  summariseRepeatRate,
  summariseRevenue,
} from "@/lib/domain/insights";
import { listDeskContacts, type DeskContactRecord } from "@/lib/data/automation";
import { getBookingSettings, listHolidays, listWorkingHours } from "@/lib/data/booking";
import {
  enqueueNotification,
  findAutomationRuleByCode,
  type MessageChannel,
} from "@/lib/data/outbox";
import {
  developerAlertRecipient,
  listActiveProducts,
  listOpenReorderAlerts,
  loadOperationsWindow,
  markReorderAlertNotified,
  openReorderAlert,
  readOperationSettingValues,
  resolveReorderAlert,
  type OperationsWindowRows,
} from "@/lib/data/operations";
import { loadSystemHealthForScan } from "@/lib/data/system-health";
import {
  addDays,
  formatDateInZone,
  formatDateKey,
  formatDateKeyLong,
  formatTimeInZone,
  weekdayOf,
} from "@/lib/datetime";
import { DEFAULT_TIME_ZONE, localTimeToInstant } from "@/lib/domain/slots";
import { formatPaise } from "@/lib/money";

import {
  recordAutomationEnqueueFailure,
  resolveRuleMessage,
  type AutomationEnqueueOutcome,
} from "./automation-message";
import { scanCalendarSync, type CalendarSyncSummary } from "./calendar-sync";

/**
 * Operations automations A14, A24, A25 and A26 (Phase 7 T4, docs/SPEC.md §7).
 *
 * ## Trigger and timing
 *
 * - A14 daily cash-up: at closing time (working hours, or the owner's
 *   `cash_up_time` override), shop zone. Dedupe: one per shop day and owner
 *   contact.
 * - A25 weekly report: Monday morning at `weekly_report_time` (default 09:00),
 *   for the previous ISO week. Dedupe: one per ISO week and owner contact.
 * - A24 low stock: whenever an active product is below its reorder level. The
 *   open reorder alert is the episode: one alert per product until a restock
 *   resolves it, then a new drop alerts again. Dedupe: one per alert and
 *   owner contact.
 * - A26 system watch: failed outbox rows and failed webhook events in the
 *   last 24 h, grouped by failure signature and hour. Dedupe: one per
 *   signature, hour bucket and recipient, so a broken job cannot spam. Backup
 *   checks have no code yet (Phase 8), reported as `not_implemented`.
 *
 * ## Audience
 *
 * All four are owner/internal reports: utility messages to the owner, not
 * customer messages, so customer consent, quiet hours and the marketing cap do
 * not apply (lib/automation/channels.ts classifies the rule codes as owner).
 * The outbox worker still re-checks the rule switch just before sending.
 *
 * ## Idempotency and failure
 *
 * Every enqueue has a unique key, so a retried scan is a duplicate. Each rule
 * degrades on its own: a failure is counted in its summary and never stops the
 * other rules or the outbox drain. `now` is an input throughout, so the
 * closing-time and Monday boundaries are testable with a fake clock.
 */

export interface OperationsReportSummary {
  ruleCode: string;
  /** False when the rule is missing or the owner switched it off. */
  enabled: boolean;
  /** What was due in this pass, before per-row checks. */
  due: number;
  enqueued: number;
  duplicates: number;
  skipped: number;
  failed: number;
}

export interface SystemWatchSummary extends OperationsReportSummary {
  /** False when no `developer_alert_recipient` is configured: no alert is sent. */
  developerAlertConfigured: boolean;
  /** No backup job or status exists yet, so it is never shown as healthy. */
  backupChecks: "not_implemented";
  /** Failed outbox rows in the lookback (A26's own rows excluded). */
  outboxFailures: number;
  /** Failed webhook events in the lookback. */
  webhookFailures: number;
}

export interface OperationsAutomationSummary {
  cashUp: OperationsReportSummary;
  lowStock: OperationsReportSummary;
  weeklyReport: OperationsReportSummary;
  systemWatch: SystemWatchSummary;
  calendarSync: CalendarSyncSummary;
}

const SYSTEM_WATCH_LOOKBACK_HOURS = 24;
const SYSTEM_WATCH_BATCH_LIMIT = 100;
const LOW_STOCK_BATCH_LIMIT = 100;

function summary(ruleCode: string): OperationsReportSummary {
  return {
    ruleCode,
    enabled: false,
    due: 0,
    enqueued: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };
}

function countOutcome(target: OperationsReportSummary, outcome: AutomationEnqueueOutcome): void {
  switch (outcome) {
    case "enqueued":
      target.enqueued += 1;
      break;
    case "duplicate":
      target.duplicates += 1;
      break;
    case "skipped":
      target.skipped += 1;
      break;
    default:
      target.failed += 1;
      break;
  }
}

/** Recipient and channel for a staff/owner contact, or null when unreachable. */
function contactRoute(contact: {
  mobile: string | null;
  email: string | null;
}): { recipient: string; channel: MessageChannel } | null {
  const mobile = contact.mobile?.trim() ?? "";

  if (mobile.length > 0) {
    return { recipient: mobile, channel: "whatsapp" };
  }

  const email = contact.email?.trim() ?? "";

  return email.length > 0 ? { recipient: email, channel: "email" } : null;
}

/** Owner accounts only: these reports are money and operations, not the desk's. */
async function ownerContacts(): Promise<DeskContactRecord[] | null> {
  const contacts = await listDeskContacts();

  return contacts.status === "ok"
    ? contacts.data.filter((contact) => contact.roleCode === "owner")
    : null;
}

async function enqueueOrFail(
  input: Parameters<typeof enqueueNotification>[0],
): Promise<AutomationEnqueueOutcome> {
  try {
    const result = await enqueueNotification(input);

    if (result.status === "error") {
      return "failed";
    }

    return result.data.inserted ? "enqueued" : "duplicate";
  } catch {
    return "failed";
  }
}

/** "3 PM" for a 0-23 hour; used in the busy-hours line. */
export function formatHourLabel(hour: number): string {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  const suffix = normalized < 12 ? "AM" : "PM";
  const display = normalized % 12 === 0 ? 12 : normalized % 12;

  return `${display} ${suffix}`;
}

function formatRate(percent: number | null): string {
  return percent === null ? "no data" : `${percent}%`;
}

/** A short, recipient-free version of an internal error for an alert body. */
export function redactFailureText(text: string | null | undefined, max = 120): string {
  const raw = (text ?? "").replace(/\s+/g, " ").trim();

  if (raw.length === 0) {
    return "No error text was recorded.";
  }

  const redacted = raw
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "[number]");

  return redacted.length > max ? `${redacted.slice(0, max - 1)}...` : redacted;
}

function formatInstant(instant: string): string {
  const date = formatDateInZone(instant, DEFAULT_TIME_ZONE);
  const time = formatTimeInZone(instant, DEFAULT_TIME_ZONE);

  return `${date} ${time}`.trim();
}

// ---------------------------------------------------------------------------
// A14: daily cash-up
// ---------------------------------------------------------------------------

function methodTotal(cashUp: CashUpSummary, method: (typeof CASH_UP_METHODS)[number]): number {
  return cashUp.byMethod.find((row) => row.method === method)?.netPaise ?? 0;
}

/**
 * Joins message lines, capped so one WhatsApp template parameter stays inside
 * the provider's length limit on a very busy day; the rest are counted.
 */
function joinCapped(lines: readonly string[], max = 10): string {
  if (lines.length === 0) {
    return "none";
  }

  const shown = lines.slice(0, max);

  if (lines.length > max) {
    shown.push(`and ${lines.length - max} more`);
  }

  return shown.join("; ");
}

/** One day's owner-facing cash-up message, built from the domain summary. */
function cashUpPayload(input: {
  cashUp: CashUpSummary;
  rows: OperationsWindowRows;
  day: string;
  timeZone: string;
}): Record<string, unknown> {
  const staffName = new Map(input.rows.staff.map((row) => [row.id, row.displayName]));
  const customerById = new Map(input.rows.customers.map((row) => [row.id, row.fullName]));
  const customerByAppointment = new Map(
    input.rows.appointments.map((row) => [row.id, customerById.get(row.customerId) ?? "Customer"]),
  );

  const barberLines = joinCapped(
    input.cashUp.byStaff.map(
      (row) =>
        `${row.staffId === null ? "No appointment" : (staffName.get(row.staffId) ?? "Barber")}: ${formatPaise(row.netPaise)}`,
    ),
  );

  const unpaidLines = joinCapped(
    input.cashUp.unpaid.map((row) => {
      const time = formatTimeInZone(row.startsAt, input.timeZone);
      const name = customerByAppointment.get(row.appointmentId) ?? "Customer";

      return `${time} ${name}: ${formatPaise(row.balancePaise)} due`;
    }),
  );

  return {
    cash_up_date: formatDateKeyLong(input.day),
    cash_total: formatPaise(methodTotal(input.cashUp, "cash")),
    upi_total: formatPaise(methodTotal(input.cashUp, "upi")),
    card_total: formatPaise(methodTotal(input.cashUp, "card")),
    other_total: formatPaise(
      methodTotal(input.cashUp, "other") + methodTotal(input.cashUp, "unknown"),
    ),
    net_total: formatPaise(input.cashUp.netPaise),
    barber_lines: barberLines,
    unpaid_lines: unpaidLines,
  };
}

/**
 * A14: at closing, the owner gets the day's totals by method and barber plus
 * the unpaid list. The money math is `summariseCashUp` (the same module the
 * Money screen uses); this only loads the day's rows and formats the message.
 */
export async function scanDailyCashUp(input: {
  now: Date;
}): Promise<OperationsReportSummary> {
  const result = summary(AUTOMATION_RULE.dailyCashUp);

  try {
    const rule = await findAutomationRuleByCode(AUTOMATION_RULE.dailyCashUp);

    if (rule.status === "error") {
      result.failed += 1;
      return result;
    }

    if (rule.data === null || !rule.data.isEnabled) {
      return result;
    }

    result.enabled = true;

    const [settings, workingHours, holidays, extra] = await Promise.all([
      getBookingSettings(),
      listWorkingHours(),
      listHolidays(),
      readOperationSettingValues(["cash_up_time"]),
    ]);

    if (
      settings.status === "error" ||
      workingHours.status === "error" ||
      holidays.status === "error" ||
      extra.status === "error"
    ) {
      result.failed += 1;
      return result;
    }

    const timeZone = settings.data.timeZone;
    const override = extra.data.get("cash_up_time");
    const closingTimeFor = (day: string): string | null => {
      const weekday = weekdayOf(day);

      return weekday === null
        ? null
        : shopClosingTime({
            dateKey: day,
            weekday,
            workingHours: workingHours.data,
            holidays: holidays.data,
          });
    };
    const days = cashUpDueDays({
      now: input.now,
      timeZone,
      closingTimeFor,
      overrideTime: typeof override === "string" ? override : null,
    });

    if (days.length === 0) {
      return result;
    }

    const [contacts, message] = await Promise.all([
      ownerContacts(),
      resolveRuleMessage(AUTOMATION_RULE.dailyCashUp, AUTOMATION_RULE.dailyCashUp),
    ]);

    if (contacts === null || message.status === "error") {
      result.failed += 1;
      return result;
    }

    for (const day of days) {
      result.due += 1;

      if (contacts.length === 0) {
        result.skipped += 1;
        continue;
      }

      const from = localTimeToInstant(day, "00:00", timeZone);
      const to = localTimeToInstant(addDays(day, 1), "00:00", timeZone);

      if (from === null || to === null) {
        result.failed += 1;
        continue;
      }

      const fromIso = from.toISOString();
      const toIso = to.toISOString();
      const rows = await loadOperationsWindow({
        fromIso,
        toIso,
        includeAppointmentHistory: true,
      });

      if (rows.status === "error") {
        result.failed += 1;
        continue;
      }

      const cashUp = summariseCashUp({
        fromIso,
        toIso,
        payments: rows.data.payments.map((row) => ({
          id: row.id,
          appointmentId: row.appointmentId,
          amountPaise: row.amountPaise,
          status: row.status,
          method: row.method,
          capturedAt: row.capturedAt,
          createdAt: row.createdAt,
        })),
        refunds: rows.data.refunds.map((row) => ({
          id: row.id,
          paymentId: row.paymentId,
          amountPaise: row.amountPaise,
          status: row.status,
          processedAt: row.processedAt,
          createdAt: row.createdAt,
        })),
        appointments: rows.data.appointments.map((row) => ({
          id: row.id,
          staffId: row.staffId,
          status: row.status,
          pricePaise: row.pricePaise,
          startsAt: row.startsAt,
        })),
      });
      const payload = cashUpPayload({ cashUp, rows: rows.data, day, timeZone });

      for (const contact of contacts) {
        const route = contactRoute(contact);

        if (route === null) {
          result.skipped += 1;
          continue;
        }

        const outcome = await enqueueOrFail({
          dedupeKey: messageKeys.dailyCashUp(day, contact.id),
          customerId: null,
          appointmentId: null,
          templateId: message.data.templateId,
          channel: route.channel,
          recipient: route.recipient,
          payload,
          scheduledAt: input.now.toISOString(),
          messageKind: "utility",
        });

        if (outcome === "failed") {
          await recordAutomationEnqueueFailure({
            entityTable: "settings",
            entityId: day,
            ruleCode: AUTOMATION_RULE.dailyCashUp,
            dedupeKey: messageKeys.dailyCashUp(day, contact.id),
            recipientKind: "owner",
            errorCode: "enqueue_failed",
          });
        }

        countOutcome(result, outcome);
      }
    }

    return result;
  } catch {
    result.failed += 1;
    return result;
  }
}

// ---------------------------------------------------------------------------
// A25: weekly report
// ---------------------------------------------------------------------------

/**
 * A25: Monday morning, the previous ISO week's revenue, bookings, no-shows,
 * repeat rate and busy hours. The metrics reuse the Insights domain functions
 * (lib/domain/insights.ts); this only loads the week and formats it.
 */
export async function scanWeeklyReport(input: {
  now: Date;
}): Promise<OperationsReportSummary> {
  const result = summary(AUTOMATION_RULE.weeklyReport);

  try {
    const rule = await findAutomationRuleByCode(AUTOMATION_RULE.weeklyReport);

    if (rule.status === "error") {
      result.failed += 1;
      return result;
    }

    if (rule.data === null || !rule.data.isEnabled) {
      return result;
    }

    result.enabled = true;

    const [settings, extra] = await Promise.all([
      getBookingSettings(),
      readOperationSettingValues(["weekly_report_time"]),
    ]);

    if (settings.status === "error" || extra.status === "error") {
      result.failed += 1;
      return result;
    }

    const timeZone = settings.data.timeZone;
    const time = extra.data.get("weekly_report_time");
    const window = weeklyReportWindow({
      now: input.now,
      timeZone,
      time: typeof time === "string" ? time : null,
    });

    if (window === null) {
      return result;
    }

    result.due = 1;

    const [contacts, message] = await Promise.all([
      ownerContacts(),
      resolveRuleMessage(AUTOMATION_RULE.weeklyReport, AUTOMATION_RULE.weeklyReport),
    ]);

    if (contacts === null || message.status === "error") {
      result.failed += 1;
      return result;
    }

    if (contacts.length === 0) {
      result.skipped += 1;
      return result;
    }

    const from = localTimeToInstant(window.fromDay, "00:00", timeZone);
    const to = localTimeToInstant(addDays(window.toDay, 1), "00:00", timeZone);

    if (from === null || to === null) {
      result.failed += 1;
      return result;
    }

    const rows = await loadOperationsWindow({
      fromIso: from.toISOString(),
      toIso: to.toISOString(),
    });

    if (rows.status === "error") {
      result.failed += 1;
      return result;
    }

    const revenue = summariseRevenue({
      fromDay: window.fromDay,
      toDay: window.toDay,
      timeZone,
      payments: rows.data.payments.map((row) => ({
        amountPaise: row.amountPaise,
        status: row.status,
        capturedAt: row.capturedAt,
        createdAt: row.createdAt,
      })),
      refunds: rows.data.refunds.map((row) => ({
        amountPaise: row.amountPaise,
        status: row.status,
        processedAt: row.processedAt,
        createdAt: row.createdAt,
      })),
    });
    const repeat = summariseRepeatRate({
      fromDay: window.fromDay,
      toDay: window.toDay,
      timeZone,
      appointments: rows.data.appointments.map((row) => ({
        customerId: row.customerId,
        status: row.status,
        startsAt: row.startsAt,
      })),
    });
    const noShows = summariseNoShowRate({
      fromDay: window.fromDay,
      toDay: window.toDay,
      timeZone,
      appointments: rows.data.appointments.map((row) => ({
        status: row.status,
        startsAt: row.startsAt,
        cancelledAt: row.cancelledAt,
      })),
      lateCancelWindowMinutes: settings.data.freeCancelHours * 60,
    });
    const peak = summarisePeakHours({
      fromDay: window.fromDay,
      toDay: window.toDay,
      timeZone,
      appointments: rows.data.appointments.map((row) => ({
        status: row.status,
        startsAt: row.startsAt,
      })),
    });

    const bookingsCount = rows.data.appointments.filter(
      (row) => row.status !== "held" && row.status !== "expired",
    ).length;
    const busyHours =
      peak.busiest.length === 0
        ? "none"
        : peak.busiest.map((row) => `${formatHourLabel(row.hour)} (${row.count})`).join(", ");

    const payload = {
      week_label: `${formatDateKey(window.fromDay)} - ${formatDateKey(window.toDay)}`,
      revenue_total: formatPaise(revenue.netPaise),
      bookings_count: String(bookingsCount),
      no_show_count: String(noShows.noShows),
      no_show_rate: formatRate(noShows.percent),
      repeat_rate: formatRate(repeat.percent),
      busy_hours: busyHours,
    };

    for (const contact of contacts) {
      const route = contactRoute(contact);

      if (route === null) {
        result.skipped += 1;
        continue;
      }

      const outcome = await enqueueOrFail({
        dedupeKey: messageKeys.weeklyReport(window.weekKey, contact.id),
        customerId: null,
        appointmentId: null,
        templateId: message.data.templateId,
        channel: route.channel,
        recipient: route.recipient,
        payload,
        scheduledAt: input.now.toISOString(),
        messageKind: "utility",
      });

      if (outcome === "failed") {
        await recordAutomationEnqueueFailure({
          entityTable: "settings",
          entityId: window.weekKey,
          ruleCode: AUTOMATION_RULE.weeklyReport,
          dedupeKey: messageKeys.weeklyReport(window.weekKey, contact.id),
          recipientKind: "owner",
          errorCode: "enqueue_failed",
        });
      }

      countOutcome(result, outcome);
    }

    return result;
  } catch {
    result.failed += 1;
    return result;
  }
}

// ---------------------------------------------------------------------------
// A24: low stock
// ---------------------------------------------------------------------------

/**
 * A24: an active product below its reorder level opens one reorder alert (the
 * reorder list) and alerts the owner once per alert. Staying low is a
 * duplicate; a restock resolves the alert, and the next drop opens a new one
 * and alerts again.
 */
export async function scanLowStock(input: { now: Date }): Promise<OperationsReportSummary> {
  const result = summary(AUTOMATION_RULE.lowStock);

  try {
    const rule = await findAutomationRuleByCode(AUTOMATION_RULE.lowStock);

    if (rule.status === "error") {
      result.failed += 1;
      return result;
    }

    if (rule.data === null || !rule.data.isEnabled) {
      return result;
    }

    result.enabled = true;

    const [products, alerts, contacts, message] = await Promise.all([
      listActiveProducts(),
      listOpenReorderAlerts(),
      ownerContacts(),
      resolveRuleMessage(AUTOMATION_RULE.lowStock, AUTOMATION_RULE.lowStock),
    ]);

    if (
      products.status === "error" ||
      alerts.status === "error" ||
      contacts === null ||
      message.status === "error"
    ) {
      result.failed += 1;
      return result;
    }

    const openByProduct = new Map(alerts.data.map((alert) => [alert.productId, alert]));
    const nowIso = input.now.toISOString();

    for (const product of products.data.slice(0, LOW_STOCK_BATCH_LIMIT)) {
      const open = openByProduct.get(product.id);

      if (product.stockQuantity >= product.reorderLevel) {
        if (open !== undefined) {
          await resolveReorderAlert({ id: open.id, nowIso, reason: "restocked" });
        }

        continue;
      }

      result.due += 1;

      let alert = open;

      if (alert === undefined) {
        const opened = await openReorderAlert({
          productId: product.id,
          reorderLevel: product.reorderLevel,
          stockQuantity: product.stockQuantity,
          nowIso,
        });

        if (opened.status === "error") {
          result.failed += 1;
          continue;
        }

        alert = opened.data;
      }

      if (alert.notifiedAt !== null) {
        // Already on the reorder list and already alerted: one episode, one alert.
        result.skipped += 1;
        continue;
      }

      if (contacts.length === 0) {
        result.skipped += 1;
        continue;
      }

      let anyQueued = false;
      let anyFailed = false;

      for (const contact of contacts) {
        const route = contactRoute(contact);

        if (route === null) {
          result.skipped += 1;
          continue;
        }

        const outcome = await enqueueOrFail({
          dedupeKey: messageKeys.lowStock(product.id, alert.id, contact.id),
          customerId: null,
          appointmentId: null,
          templateId: message.data.templateId,
          channel: route.channel,
          recipient: route.recipient,
          payload: {
            product_name: product.name,
            sku: product.sku,
            stock_quantity: String(product.stockQuantity),
            reorder_level: String(product.reorderLevel),
          },
          scheduledAt: nowIso,
          messageKind: "utility",
        });

        if (outcome === "enqueued" || outcome === "duplicate") {
          anyQueued = true;
        }

        if (outcome === "failed") {
          anyFailed = true;
          await recordAutomationEnqueueFailure({
            entityTable: "products",
            entityId: product.id,
            ruleCode: AUTOMATION_RULE.lowStock,
            dedupeKey: messageKeys.lowStock(product.id, alert.id, contact.id),
            recipientKind: "owner",
            errorCode: "enqueue_failed",
          });
        }

        countOutcome(result, outcome);
      }

      if (anyQueued && !anyFailed) {
        // Only after every owner alert is queued: a failed enqueue is retried
        // next pass (the queued ones are duplicates by their key).
        await markReorderAlertNotified({ id: alert.id, nowIso });
      }
    }

    return result;
  } catch {
    result.failed += 1;
    return result;
  }
}

// ---------------------------------------------------------------------------
// A26: system watch
// ---------------------------------------------------------------------------

interface FailureGroup {
  kind: "outbox" | "webhook";
  /** Human label: the rule code, or the provider and event type. */
  label: string;
  signature: string;
  bucket: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  error: string | null;
}

function groupKey(group: Pick<FailureGroup, "kind" | "signature" | "bucket">): string {
  return `${group.kind}:${group.signature}:${group.bucket}`;
}

/**
 * A26: failed outbox rows and failed webhooks in the last 24 h, one owner
 * message per failure signature and hour. The A26 rows themselves are
 * excluded, so a failed alert can never alert on itself forever.
 */
export async function scanSystemWatch(input: { now: Date }): Promise<SystemWatchSummary> {
  const result: SystemWatchSummary = {
    ...summary(AUTOMATION_RULE.systemWatch),
    developerAlertConfigured: false,
    backupChecks: "not_implemented",
    outboxFailures: 0,
    webhookFailures: 0,
  };

  try {
    const rule = await findAutomationRuleByCode(AUTOMATION_RULE.systemWatch);

    if (rule.status === "error") {
      result.failed += 1;
      return result;
    }

    if (rule.data === null || !rule.data.isEnabled) {
      return result;
    }

    result.enabled = true;

    const [health, settings, message] = await Promise.all([
      loadSystemHealthForScan(input.now, SYSTEM_WATCH_BATCH_LIMIT, SYSTEM_WATCH_LOOKBACK_HOURS),
      readOperationSettingValues(["developer_alert_recipient"]),
      resolveRuleMessage(AUTOMATION_RULE.systemWatch, AUTOMATION_RULE.systemWatch),
    ]);

    if (health.status === "error" || settings.status === "error" || message.status === "error") {
      result.failed += 1;
      return result;
    }

    const recipient = developerAlertRecipient(settings.data);

    result.developerAlertConfigured = recipient.length > 0;

    const groups = new Map<string, FailureGroup>();
    const add = (
      entry: Pick<FailureGroup, "kind" | "label" | "signature" | "firstSeen" | "error"> & {
        bucket: string | null;
      },
    ) => {
      if (entry.bucket === null) {
        return;
      }

      const key = groupKey({ kind: entry.kind, signature: entry.signature, bucket: entry.bucket });
      const existing = groups.get(key);

      if (existing === undefined) {
        groups.set(key, {
          kind: entry.kind,
          label: entry.label,
          signature: entry.signature,
          bucket: entry.bucket,
          count: 1,
          firstSeen: entry.firstSeen,
          lastSeen: entry.firstSeen,
          error: entry.error,
        });

        return;
      }

      existing.count += 1;

      if (entry.firstSeen < existing.firstSeen) {
        existing.firstSeen = entry.firstSeen;
      }

      if (entry.firstSeen > existing.lastSeen) {
        existing.lastSeen = entry.firstSeen;
      }

      if (existing.error === null && entry.error !== null) {
        existing.error = entry.error;
      }
    };

    for (const row of health.data.outbox) {
      if (row.dedupeKey.startsWith(`${AUTOMATION_RULE.systemWatch}:`)) {
        continue;
      }

      result.outboxFailures += 1;
      add({
        kind: "outbox",
        label: ruleCodeFromDedupeKey(row.dedupeKey) ?? "outbox",
        signature: normaliseFailureCode(row.lastError, "outbox_failed"),
        bucket: failureBucket(row.failedAt),
        firstSeen: row.failedAt,
        error: row.lastError,
      });
    }

    for (const row of health.data.webhooks) {
      result.webhookFailures += 1;
      add({
        kind: "webhook",
        label: `${row.provider} ${row.eventType ?? "webhook"}`.trim(),
        signature: normaliseFailureCode(row.error ?? row.eventType, "webhook_failed"),
        bucket: failureBucket(row.receivedAt),
        firstSeen: row.receivedAt,
        error: row.error,
      });
    }

    for (const group of groups.values()) {
      result.due += 1;

      if (recipient.length === 0) {
        result.skipped += 1;
        continue;
      }

      const kind = recipientKind(recipient);

      if (kind === "unknown") {
        result.skipped += 1;
        continue;
      }

      const channel: MessageChannel = kind === "email" ? "email" : "whatsapp";
      const outcome = await enqueueOrFail({
        dedupeKey: messageKeys.systemWatch(
          group.kind,
          group.signature,
          group.bucket,
          "developer",
        ),
        customerId: null,
        appointmentId: null,
        templateId: message.data.templateId,
        channel,
        recipient,
        payload: {
          failure_kind: group.kind === "outbox" ? "Outbox message" : "Webhook",
          failure_label: group.label,
          failure_count: String(group.count),
          first_seen: formatInstant(group.firstSeen),
          last_seen: formatInstant(group.lastSeen),
          error_line: redactFailureText(group.error),
        },
        scheduledAt: input.now.toISOString(),
        messageKind: "utility",
      });

      if (outcome === "failed") {
        await recordAutomationEnqueueFailure({
          entityTable: "settings",
          entityId: group.signature,
          ruleCode: AUTOMATION_RULE.systemWatch,
          dedupeKey: messageKeys.systemWatch(group.kind, group.signature, group.bucket, "developer"),
          recipientKind: "developer",
          errorCode: "enqueue_failed",
        });
      }

      countOutcome(result, outcome);
    }

    return result;
  } catch {
    result.failed += 1;
    return result;
  }
}

// ---------------------------------------------------------------------------
// One pass
// ---------------------------------------------------------------------------

function emptySystemWatchSummary(): SystemWatchSummary {
  return {
    ...summary(AUTOMATION_RULE.systemWatch),
    developerAlertConfigured: false,
    backupChecks: "not_implemented",
    outboxFailures: 0,
    webhookFailures: 0,
  };
}

function emptyCalendarSummary(): CalendarSyncSummary {
  return {
    ruleCode: AUTOMATION_RULE.calendarSync,
    enabled: false,
    configured: false,
    due: 0,
    synced: 0,
    deleted: 0,
    unchanged: 0,
    skipped: 0,
    unavailable: 0,
    failed: 0,
  };
}

async function safe<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

/** A fallback that is honest about an unexpected throw: it counts as a failure. */
function failedSummary(ruleCode: string): OperationsReportSummary {
  return { ...summary(ruleCode), failed: 1 };
}

/** Every operations summary at zero, with the rules switched off. */
export function emptyOperationsSummary(): OperationsAutomationSummary {
  return {
    cashUp: summary(AUTOMATION_RULE.dailyCashUp),
    lowStock: summary(AUTOMATION_RULE.lowStock),
    weeklyReport: summary(AUTOMATION_RULE.weeklyReport),
    systemWatch: emptySystemWatchSummary(),
    calendarSync: emptyCalendarSummary(),
  };
}

/**
 * Runs all five operations automations for one scheduler pass. Each one
 * degrades on its own; a failure is counted in its summary, never thrown.
 */
export async function scanOperationsAutomations(input: {
  now: Date;
  batchSize?: number;
}): Promise<OperationsAutomationSummary> {
  const [cashUp, lowStock, weeklyReport, systemWatch, calendarSync] = await Promise.all([
    safe(() => scanDailyCashUp({ now: input.now }), failedSummary(AUTOMATION_RULE.dailyCashUp)),
    safe(() => scanLowStock({ now: input.now }), failedSummary(AUTOMATION_RULE.lowStock)),
    safe(() => scanWeeklyReport({ now: input.now }), failedSummary(AUTOMATION_RULE.weeklyReport)),
    safe(() => scanSystemWatch({ now: input.now }), {
      ...emptySystemWatchSummary(),
      failed: 1,
    }),
    safe(() => scanCalendarSync({ now: input.now, batchSize: input.batchSize }), {
      ...emptyCalendarSummary(),
      failed: 1,
    }),
  ]);

  return { cashUp, lowStock, weeklyReport, systemWatch, calendarSync };
}
