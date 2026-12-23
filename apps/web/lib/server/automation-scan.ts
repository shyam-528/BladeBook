import { epochSeconds, messageKeys } from "@/lib/automation/keys";
import {
  AUTOMATION_RULE,
  REMINDER_APPOINTMENT_STATUSES,
  REMINDER_RULES,
  type ReminderRuleDefinition,
} from "@/lib/automation/rules";
import {
  listConfirmedAppointmentsMissingConfirmation,
  listCustomerRecipients,
  listReminderCandidates,
} from "@/lib/data/automation";
import { findAutomationRuleByCode, enqueueNotification } from "@/lib/data/outbox";
import { findActiveTemplate } from "@/lib/data/templates";
import { listStaffDisplayNames } from "@/lib/data/customer";
import { absoluteUrl } from "@/lib/seo";
import { shop } from "@/lib/shop";
import { enqueueBookingConfirmation } from "./booking-automation";
import { serviceError, type ServiceResult } from "./errors";
import {
  scanLateAlerts,
  scanStaffSchedule,
  type LateAlertScanSummary,
  type OperationScanSummary,
} from "./operations-scan";
import { scanQueueUpdates, type QueueUpdateScanSummary } from "./queue";
import { scanVisitRewards, type VisitRewardScanSummary } from "./loyalty";
import {
  emptyRetentionSummary,
  scanRetentionAutomations,
  type RetentionScanSummary,
} from "./retention";
import {
  emptyOperationsSummary,
  scanOperationsAutomations,
  type OperationsAutomationSummary,
} from "./operations-reports";

/**
 * Due-automation scan (Phase 5 T3).
 *
 * Finds the appointments a time-based reminder (A2 at 24 h, A3 at 2 h before
 * the start) is due for and enqueues one outbox row each. It runs from
 * POST /api/v1/jobs/run before the outbox drain, so a reminder due in this pass
 * can be claimed and sent in the same minute. Nothing is sent here.
 *
 * Since the pre-Phase-6 hardening the pass starts with the healing sweep
 * (queueMissingConfirmedAppointmentMessages): confirmed appointments that
 * lost their A1 confirmation in the old separate-write era get it queued
 * again, and the reminder scans below then treat them like any other booking.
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

export interface MissingConfirmationSummary {
  /** Confirmed/checked-in appointments with no A1 row, before per-row checks. */
  scanned: number;
  enqueued: number;
  /** An A1 row for this appointment already existed (a concurrent sweep won). */
  duplicates: number;
  /** Not confirmed/checked-in any more by the time the row was rebuilt. */
  skipped: number;
  failed: number;
}

export interface QueueMissingMessagesSummary {
  /** A1 healing for confirmed appointments that had lost their confirmation. */
  confirmations: MissingConfirmationSummary;
  /** The same A2/A3 reminder pass runDueAutomationScan reports at the top level. */
  reminders: ReminderScanSummary[];
}

export interface AutomationScanSummary {
  scannedAt: string;
  /** Healing sweep: missing A1s queued, then the due A2/A3 reminders below. */
  missingMessages: QueueMissingMessagesSummary;
  reminders: ReminderScanSummary[];
  /** A7 late alert to the customer and to the desk/owner. */
  lateAlerts: LateAlertScanSummary;
  /** A9 "you are next" for walk-ins with exactly one person ahead. */
  queueUpdates: QueueUpdateScanSummary;
  /** A22 each barber's appointments for the day, 30 min before opening. */
  staffSchedule: OperationScanSummary;
  /** A20/A21 healing: missing stamps, rewards and referral credits. */
  loyalty: VisitRewardScanSummary;
  /** A15/A17/A18/A19 marketing scans (A16 fires from the feedback submit). */
  retention: RetentionScanSummary;
  /** A14/A23/A24/A25/A26 operations: reports, low stock, system watch, calendar. */
  operations: OperationsAutomationSummary;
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
 * Healing sweep for A1 (pre-Phase-6 hardening).
 *
 * Normal confirms now write their A1 row in the same transaction as the
 * booking, but confirmations queued by the older separate-write code - and
 * the paths that still confirm separately (the paid webhook, the waitlist
 * claim) - can still be missing when a process dies between the two writes.
 * This finds confirmed/checked-in appointments with no A1 row at all and
 * queues the missing confirmation through the same enqueue path as every
 * other A1, so payload, consent and audit behaviour is unchanged. A healed
 * A1 has no calendar line (the raw manage token is not recoverable from its
 * hash), exactly like a webhook-confirmed booking.
 *
 * Only `confirmed`/`checked_in` are candidates (REMINDER_APPOINTMENT_STATUSES,
 * the same states that may receive reminders): cancelled, completed and
 * no-show appointments are never offered, the candidate query excludes them,
 * and the enqueue re-checks the status before writing. An appointment whose
 * A1 row exists in any state is not a candidate, and the dedupe key makes a
 * concurrent sweep a duplicate rather than a second row. Batched oldest
 * start first; healed rows drop out of the next pass, so repeated runs make
 * progress instead of rescanning the same page.
 */
async function healMissingConfirmations(
  now: Date,
  batchSize: number,
): Promise<ServiceResult<MissingConfirmationSummary>> {
  const summary: MissingConfirmationSummary = {
    scanned: 0,
    enqueued: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };

  const candidates = await listConfirmedAppointmentsMissingConfirmation({
    statuses: REMINDER_APPOINTMENT_STATUSES,
    limit: batchSize,
  });

  if (candidates.status === "error") {
    return unavailable();
  }

  summary.scanned = candidates.data.length;

  for (const candidate of candidates.data) {
    const outcome = await enqueueBookingConfirmation({
      appointmentId: candidate.id,
      customerId: candidate.customerId,
      now,
    });

    if (outcome === "enqueued") {
      summary.enqueued += 1;
    } else if (outcome === "duplicate") {
      summary.duplicates += 1;
    } else if (outcome === "skipped") {
      summary.skipped += 1;
    } else {
      summary.failed += 1;
    }
  }

  return { status: "ok", data: summary };
}

/**
 * Queues what a confirmed booking is missing: its A1 confirmation when none
 * was ever queued, and any A2/A3 reminder that is due for it now.
 *
 * The reminders reuse scanReminder unchanged - same windows, same
 * late-booking rule (`created_at` after `starts_at - offset` skips), same
 * dedupe keys - so a healed appointment is treated exactly like one that
 * never lost its messages, and a repeat sweep is a duplicate, not a second
 * row. Cancelled/completed/no-show appointments are excluded at every step.
 */
export async function queueMissingConfirmedAppointmentMessages(
  now: Date,
  batchSize?: number,
): Promise<ServiceResult<QueueMissingMessagesSummary>> {
  const limit = clamp(batchSize ?? AUTOMATION_SCAN_BATCH_SIZE, 1, 100);
  const nowIso = now.toISOString();

  const confirmations = await healMissingConfirmations(now, limit);

  if (confirmations.status === "error") {
    return confirmations;
  }

  const reminders: ReminderScanSummary[] = [];

  for (const definition of REMINDER_RULES) {
    const scanned = await scanReminder({ definition, now, nowIso, batchSize: limit });

    if (scanned.status === "error") {
      return scanned;
    }

    reminders.push(scanned.data);
  }

  return { status: "ok", data: { confirmations: confirmations.data, reminders } };
}

/**
 * Runs one scan pass for every time-based reminder and returns what happened
 * per rule. Repeated runs are idempotent through the dedupe keys.
 *
 * The pass starts with the healing sweep (missing A1 confirmations, then the
 * same reminder scans - their summaries are reported both nested under
 * `missingMessages` and at the top level as `reminders`). The front-desk and
 * operations scans (A7, A9, A22) run in the same pass. Each section degrades
 * on its own: a queue read failure is counted in that section's summary
 * instead of stopping the reminders or the outbox drain.
 */
export async function runDueAutomationScan(
  input: RunAutomationScanInput,
): Promise<ServiceResult<AutomationScanSummary>> {
  const now = input.now;
  const nowIso = now.toISOString();
  const batchSize = clamp(input.batchSize ?? AUTOMATION_SCAN_BATCH_SIZE, 1, 100);

  const missingMessages = await queueMissingConfirmedAppointmentMessages(now, batchSize);

  if (missingMessages.status === "error") {
    return missingMessages;
  }

  const lateAlerts = await scanLateAlerts({ now, batchSize });
  const queueUpdates = await scanQueueUpdates(now);
  const staffSchedule = await scanStaffSchedule({ now, batchSize });
  const loyaltyScan = await scanVisitRewards({ now, batchSize });
  const loyalty: VisitRewardScanSummary =
    loyaltyScan.status === "ok"
      ? loyaltyScan.data
      : {
          scannedVisits: 0,
          earned: 0,
          rewards: 0,
          scannedReferrals: 0,
          referralsCredited: 0,
          failed: 0,
          unavailable: true,
        };
  // A retention failure is counted in its own summary; it never stops the
  // booking scans or the outbox drain.
  const retention: RetentionScanSummary = await scanRetentionAutomations({
    now,
    batchSize,
  }).catch(() => emptyRetentionSummary());
  // Same rule for operations: a failure is counted in its own summary.
  const operations = await scanOperationsAutomations({ now, batchSize }).catch(
    emptyOperationsSummary,
  );

  return {
    status: "ok",
    data: {
      scannedAt: nowIso,
      missingMessages: missingMessages.data,
      reminders: missingMessages.data.reminders,
      lateAlerts,
      queueUpdates,
      staffSchedule,
      loyalty,
      retention,
      operations,
    },
  };
}
