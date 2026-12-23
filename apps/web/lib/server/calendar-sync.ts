import { AUTOMATION_RULE } from "@/lib/automation/rules";
import { findAutomationRuleByCode } from "@/lib/data/outbox";
import {
  findAppointmentCalendarSource,
  listCalendarEventRows,
  listCalendarSyncCandidates,
  removeCalendarEventRow,
  saveCalendarEventRow,
  type CalendarEventRowRecord,
} from "@/lib/data/calendar-sync";
import {
  selectCalendarIntegration,
  type CalendarIntegration,
} from "@/lib/integrations/calendar";
import { shop } from "@/lib/shop";

import { shopTimeZone } from "./automation-message";

/**
 * A23 calendar sync (Phase 7 T4, docs/SPEC.md §3 and §7).
 *
 * One-way: the database is authoritative and each barber's calendar is
 * reconciled from it. The sync runs as a scan of appointments whose calendar
 * is out of date rather than as a hook on each booking write, because booking
 * changes happen in several places (TS services and transactional SQL
 * functions); reconciling covers every path, is retry-safe and can never make
 * a booking fail because a calendar provider is down.
 *
 * ## Idempotency
 *
 * - The integration's `eventKey` is `<appointment>:<barber>`, so a repeated
 *   upsert updates the same external event.
 * - `appointment_calendar_events` stores the external id per appointment,
 *   barber and provider; the SQL candidate function already drops rows whose
 *   start and barber are synced.
 * - Deletes are idempotent in the adapter, and the stored row is removed only
 *   after the adapter reports the delete.
 *
 * ## Failure behaviour
 *
 * Nothing here throws into a booking. An unconfigured or failing integration
 * is counted (`unavailable`/`failed`) and retried on the next scan; the
 * appointment stays unsynced, never wrongly marked.
 */

export const CALENDAR_SYNC_DAYS_AHEAD = 30;
export const CALENDAR_SYNC_BATCH_SIZE = 25;

/** Appointment states that no longer belong on a barber's calendar. */
const TERMINAL_STATUSES = new Set(["cancelled", "expired", "no_show"]);

export type CalendarAppointmentOutcome =
  | "synced"
  | "deleted"
  | "unchanged"
  | "skipped"
  | "unavailable"
  | "failed"
  | "rule_disabled"
  | "rule_unreadable";

export interface CalendarSyncSummary {
  ruleCode: string;
  enabled: boolean;
  /** False when the integration has no working adapter in this environment. */
  configured: boolean;
  due: number;
  synced: number;
  deleted: number;
  unchanged: number;
  skipped: number;
  unavailable: number;
  failed: number;
}

/** Stable event identity: one event per appointment and barber. */
export function calendarEventKey(appointmentId: string, staffId: string): string {
  return `${appointmentId}:${staffId}`;
}

function sameInstant(left: string | null, right: string): boolean {
  if (left === null) {
    return false;
  }

  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);

  return Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs === rightMs;
}

async function deleteRows(
  rows: readonly CalendarEventRowRecord[],
  integration: CalendarIntegration,
): Promise<{ deleted: number; failed: number; unavailable: number }> {
  const result = { deleted: 0, failed: 0, unavailable: 0 };

  for (const row of rows) {
    const deleted = await integration.deleteEvent({
      staffId: row.staffId,
      externalEventId: row.externalEventId,
    });

    if (deleted.status === "deleted") {
      const removed = await removeCalendarEventRow(row.id);

      if (removed.status === "ok") {
        result.deleted += 1;
      } else {
        result.failed += 1;
      }
    } else if (deleted.status === "unavailable") {
      result.unavailable += 1;
    } else {
      result.failed += 1;
    }
  }

  return result;
}

/**
 * Reconciles one appointment to the calendar. Exposed so a future booking hook
 * can call it directly; the scan calls it per candidate.
 */
export async function syncAppointmentCalendar(input: {
  appointmentId: string;
  now: Date;
  integration?: CalendarIntegration;
  timeZone?: string;
}): Promise<CalendarAppointmentOutcome> {
  const integration = input.integration ?? selectCalendarIntegration();
  const source = await findAppointmentCalendarSource(input.appointmentId);

  if (source.status === "error") {
    return "failed";
  }

  if (source.data === null) {
    return "skipped";
  }

  const appointment = source.data;
  const rows = await listCalendarEventRows(appointment.id);

  if (rows.status === "error") {
    return "failed";
  }

  // Only this provider's stored ids can be updated or deleted by this adapter.
  const ownRows = rows.data.filter((row) => row.provider === integration.provider);
  const endsMs = Date.parse(appointment.blockedUntil);
  const shouldDelete =
    TERMINAL_STATUSES.has(appointment.status) ||
    (Number.isFinite(endsMs) && endsMs <= input.now.getTime());

  if (shouldDelete) {
    if (ownRows.length === 0) {
      return "unchanged";
    }

    const result = await deleteRows(ownRows, integration);

    if (result.deleted > 0) {
      return "deleted";
    }

    return result.unavailable > 0 ? "unavailable" : "failed";
  }

  if (appointment.status === "held") {
    // A hold is not a booking yet: nothing is put on a barber's calendar.
    return "skipped";
  }

  // A reschedule to another barber leaves the old event behind: remove it first.
  const staleRows = ownRows.filter((row) => row.staffId !== appointment.staffId);

  if (staleRows.length > 0) {
    const deleted = await deleteRows(staleRows, integration);

    if (deleted.failed > 0 || deleted.unavailable > 0) {
      return deleted.unavailable > 0 ? "unavailable" : "failed";
    }
  }

  const current = ownRows.find((row) => row.staffId === appointment.staffId);

  if (current !== undefined && sameInstant(current.syncedStartsAt, appointment.startsAt)) {
    return "unchanged";
  }

  const timeZone = input.timeZone ?? (await shopTimeZone());
  const services = appointment.serviceNames.join(" + ");
  const synced = await integration.upsertEvent({
    eventKey: calendarEventKey(appointment.id, appointment.staffId),
    appointmentId: appointment.id,
    staffId: appointment.staffId,
    summary: `${appointment.serviceNames[0] ?? "Appointment"} - ${appointment.customerName}`,
    description: `${services.length > 0 ? services : "Appointment"}. Booking reference: ${appointment.id}.`,
    location: shop.address,
    startsAt: appointment.startsAt,
    endsAt: appointment.blockedUntil,
    timeZone,
  });

  if (synced.status === "unavailable") {
    return "unavailable";
  }

  if (synced.status !== "synced") {
    return "failed";
  }

  const saved = await saveCalendarEventRow({
    appointmentId: appointment.id,
    staffId: appointment.staffId,
    provider: integration.provider,
    externalEventId: synced.externalEventId,
    syncedStartsAt: appointment.startsAt,
    nowIso: input.now.toISOString(),
  });

  return saved.status === "ok" ? "synced" : "failed";
}

function emptySummary(): CalendarSyncSummary {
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

/**
 * One reconciliation pass. The owner's on/off rule is checked first (fail
 * closed on a missing rule, like every other automation); the SQL candidate
 * query bounds the batch so one pass stays small.
 */
export async function scanCalendarSync(input: {
  now: Date;
  integration?: CalendarIntegration;
  batchSize?: number;
}): Promise<CalendarSyncSummary> {
  const summary = emptySummary();
  const integration = input.integration ?? selectCalendarIntegration();

  summary.configured = integration.configured;

  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.calendarSync);

  if (rule.status === "error") {
    summary.failed += 1;
    return summary;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return summary;
  }

  summary.enabled = true;

  // No adapter: do not read candidates every minute only to fail them all.
  // The summary says so, and the dashboard/first configured pass catches up.
  if (!integration.configured) {
    return summary;
  }

  const batchSize = Math.max(1, Math.min(input.batchSize ?? CALENDAR_SYNC_BATCH_SIZE, 100));
  const horizon = new Date(input.now.getTime() + CALENDAR_SYNC_DAYS_AHEAD * 86_400_000);
  // One settings read per pass, not one per appointment.
  const timeZone = await shopTimeZone();
  const candidates = await listCalendarSyncCandidates({
    provider: integration.provider,
    nowIso: input.now.toISOString(),
    horizonIso: horizon.toISOString(),
    limit: batchSize,
  });

  if (candidates.status === "error") {
    summary.failed += 1;
    return summary;
  }

  summary.due = candidates.data.length;

  for (const candidate of candidates.data) {
    const outcome = await syncAppointmentCalendar({
      appointmentId: candidate.appointmentId,
      now: input.now,
      integration,
      timeZone,
    });

    switch (outcome) {
      case "synced":
        summary.synced += 1;
        break;
      case "deleted":
        summary.deleted += 1;
        break;
      case "unchanged":
        summary.unchanged += 1;
        break;
      case "skipped":
        summary.skipped += 1;
        break;
      case "unavailable":
        summary.unavailable += 1;
        break;
      default:
        summary.failed += 1;
        break;
    }
  }

  return summary;
}
