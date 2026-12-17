import { epochSeconds, messageKeys } from "@/lib/automation/keys";
import {
  AUTOMATION_RULE,
  REMINDER_APPOINTMENT_STATUSES,
  REMINDER_RULES,
  type ReminderRuleDefinition,
} from "@/lib/automation/rules";
import { listCustomerRecipients, listReminderCandidates } from "@/lib/data/automation";
import { findAutomationRuleByCode, enqueueNotification } from "@/lib/data/outbox";
import { findActiveTemplate } from "@/lib/data/templates";
import { listStaffDisplayNames } from "@/lib/data/customer";
import { absoluteUrl } from "@/lib/seo";
import { shop } from "@/lib/shop";
import { serviceError, type ServiceResult } from "./errors";
import {
  scanLateAlerts,
  scanStaffSchedule,
  type LateAlertScanSummary,
  type OperationScanSummary,
} from "./operations-scan";
import { scanQueueUpdates, type QueueUpdateScanSummary } from "./queue";

/**
 * Due-automation scan (Phase 5 T3).
 *
 * Finds the appointments a time-based reminder (A2 at 24 h, A3 at 2 h before
 * the start) is due for and enqueues one outbox row each. It runs from
 * POST /api/v1/jobs/run before the outbox drain, so a reminder due in this pass
 * can be claimed and sent in the same minute. Nothing is sent here.
 *
 * ## Idempotency
 *
 * The dedupe key carries the appointment and the start instant in seconds
 * (`a2_day_before_reminder:<appointment>:<epoch>`), so running the scan every
 * minute - or twice at once - inserts at most one row per rule, appointment and
 * scheduled time (the unique index). A reschedule changes the start, so a new
 * key is allowed for the new time while A4 supersedes the old rows.
 *
 * ## What is skipped
 *
 * - The rule is missing or switched off: the owner's on/off switch. The worker
 *   re-checks it before sending too.
 * - The booking was made later than the reminder window (SPEC §7 A2/A3):
 *   `created_at` after `starts_at - offset` means no "tomorrow" reminder for a
 *   booking made today.
 * - The appointment is not confirmed/checked_in, already started, or has no
 *   customer with a mobile: the query and recipient read exclude them.
 * - Cancelled, completed and no-show appointments are never selected; the
 *   worker also re-checks status before sending.
 *
 * `now` is an input, so the whole scan is testable with a fake clock
 * (docs/SPEC.md §4).
 */

export const AUTOMATION_SCAN_BATCH_SIZE = 50;

export interface ReminderScanSummary {
  ruleCode: string;
  /** False when the rule is missing or the owner switched it off. */
  enabled: boolean;
  /** Appointments inside the reminder window, before the per-row checks. */
  due: number;
  enqueued: number;
  /** A row for this appointment and start already existed. */
  duplicates: number;
  skippedLateBooking: number;
  skippedNoRecipient: number;
  failed: number;
}

export interface AutomationScanSummary {
  scannedAt: string;
  reminders: ReminderScanSummary[];
  /** A7 late alert to the customer and to the desk/owner. */
  lateAlerts: LateAlertScanSummary;
  /** A9 "you are next" for walk-ins with exactly one person ahead. */
  queueUpdates: QueueUpdateScanSummary;
  /** A22 each barber's appointments for the day, 30 min before opening. */
  staffSchedule: OperationScanSummary;
}

export interface RunAutomationScanInput {
  now: Date;
  /** Maximum candidates per reminder rule; the next run handles the rest. */
  batchSize?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(Math.max(Math.floor(value), min), max);
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "AUTOMATION_UNAVAILABLE",
      "The automation scan is unavailable right now.",
      503,
    ),
  };
}

/** The reminder payload; `appointment_time` is filled by the worker from the row. */
function reminderPayload(input: {
  ruleCode: string;
  appointmentId: string;
  startsAt: string;
  staffName: string;
}): Record<string, unknown> {
  // Keys are the template's variable names (message_templates.variables).
  const base = {
    appointmentId: input.appointmentId,
    startsAt: input.startsAt,
    staff_name: input.staffName,
  };

  return input.ruleCode === AUTOMATION_RULE.dayBeforeReminder
    ? { ...base, manage_url: absoluteUrl("/my-bookings") }
    : { ...base, map_url: shop.directionsHref };
}

async function scanReminder(input: {
  definition: ReminderRuleDefinition;
  now: Date;
  nowIso: string;
  batchSize: number;
}): Promise<ServiceResult<ReminderScanSummary>> {
  const { definition, now, nowIso } = input;
  const summary: ReminderScanSummary = {
    ruleCode: definition.ruleCode,
    enabled: false,
    due: 0,
    enqueued: 0,
    duplicates: 0,
    skippedLateBooking: 0,
    skippedNoRecipient: 0,
    failed: 0,
  };

  const rule = await findAutomationRuleByCode(definition.ruleCode);

  if (rule.status === "error") {
    return unavailable();
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return { status: "ok", data: summary };
  }

  summary.enabled = true;

  const offsetMinutes = Math.abs(rule.data.timingOffsetMinutes ?? definition.defaultOffsetMinutes);
  const offsetMs = offsetMinutes * 60_000;
  const dueTo = new Date(now.getTime() + offsetMs).toISOString();

  const candidates = await listReminderCandidates({
    statuses: REMINDER_APPOINTMENT_STATUSES,
    fromIso: nowIso,
    toIso: dueTo,
    limit: input.batchSize,
  });

  if (candidates.status === "error") {
    return unavailable();
  }

  summary.due = candidates.data.length;

  if (candidates.data.length === 0) {
    return { status: "ok", data: summary };
  }

  const customerIds = [...new Set(candidates.data.map((row) => row.customerId))];
  const staffIds = [...new Set(candidates.data.map((row) => row.staffId))];
  const [recipients, staffNames] = await Promise.all([
    listCustomerRecipients(customerIds),
    listStaffDisplayNames(staffIds),
  ]);

  if (recipients.status === "error" || staffNames.status === "error") {
    return unavailable();
  }

  let templateId = rule.data.templateId;

  if (templateId === null) {
    const template = await findActiveTemplate({ code: definition.ruleCode });

    if (template.status === "error") {
      return unavailable();
    }

    templateId = template.data?.id ?? null;
  }

  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));
  const channel = rule.data.channel ?? "whatsapp";

  for (const candidate of candidates.data) {
    const startsMs = Date.parse(candidate.startsAt);
    const createdMs = Date.parse(candidate.createdAt);

    if (!Number.isFinite(startsMs) || !Number.isFinite(createdMs)) {
      summary.failed += 1;
      continue;
    }

    // Booked later than the reminder window: the customer already knows.
    if (createdMs > startsMs - offsetMs) {
      summary.skippedLateBooking += 1;
      continue;
    }

    const recipient = recipientById.get(candidate.customerId);

    if (recipient === undefined || recipient.mobile.trim().length === 0) {
      summary.skippedNoRecipient += 1;
      continue;
    }

    const epoch = epochSeconds(candidate.startsAt);

    if (epoch === null) {
      summary.failed += 1;
      continue;
    }

    const dedupeKey =
      definition.ruleCode === AUTOMATION_RULE.dayBeforeReminder
        ? messageKeys.dayBeforeReminder(candidate.id, epoch)
        : messageKeys.finalReminder(candidate.id, epoch);

    const enqueued = await enqueueNotification({
      dedupeKey,
      customerId: candidate.customerId,
      appointmentId: candidate.id,
      templateId,
      channel,
      recipient: recipient.mobile,
      payload: reminderPayload({
        ruleCode: definition.ruleCode,
        appointmentId: candidate.id,
        startsAt: candidate.startsAt,
        staffName: staffNames.data[candidate.staffId] ?? "our team",
      }),
      scheduledAt: nowIso,
    });

    if (enqueued.status === "error") {
      summary.failed += 1;
      continue;
    }

    if (enqueued.data.inserted) {
      summary.enqueued += 1;
    } else {
      summary.duplicates += 1;
    }
  }

  return { status: "ok", data: summary };
}

/**
 * Runs one scan pass for every time-based reminder and returns what happened
 * per rule. Repeated runs are idempotent through the dedupe keys.
 *
 * The front-desk and operations scans (A7, A9, A22) run in the same pass. Each
 * section degrades on its own: a queue read failure is counted in that
 * section's summary instead of stopping the reminders or the outbox drain.
 */
export async function runDueAutomationScan(
  input: RunAutomationScanInput,
): Promise<ServiceResult<AutomationScanSummary>> {
  const now = input.now;
  const nowIso = now.toISOString();
  const batchSize = clamp(input.batchSize ?? AUTOMATION_SCAN_BATCH_SIZE, 1, 100);
  const reminders: ReminderScanSummary[] = [];

  for (const definition of REMINDER_RULES) {
    const scanned = await scanReminder({ definition, now, nowIso, batchSize });

    if (scanned.status === "error") {
      return scanned;
    }

    reminders.push(scanned.data);
  }

  const lateAlerts = await scanLateAlerts({ now, batchSize });
  const queueUpdates = await scanQueueUpdates(now);
  const staffSchedule = await scanStaffSchedule({ now, batchSize });

  return {
    status: "ok",
    data: { scannedAt: nowIso, reminders, lateAlerts, queueUpdates, staffSchedule },
  };
}
