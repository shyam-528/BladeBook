import {
  LATE_ALERT_GRACE_MINUTES,
  LATE_ALERT_LOOKBACK_MINUTES,
  STAFF_SCHEDULE_CATCH_UP_MINUTES,
  STAFF_SCHEDULE_LEAD_MINUTES,
  AUTOMATION_RULE,
} from "@/lib/automation/rules";
import {
  listAppointmentsInRange,
  listCustomerRecipients,
  listDeskContacts,
  listReminderCandidates,
  listStaffContacts,
} from "@/lib/data/automation";
import { findAutomationRuleByCode } from "@/lib/data/outbox";
import { listWorkingHours, listHolidays, getBookingSettings } from "@/lib/data/booking";
import {
  listAppointmentServiceLines,
  listStaffDisplayNames,
} from "@/lib/data/customer";
import { addDays, formatDateKey, localDateKey, weekdayOf } from "@/lib/datetime";
import { localTimeToInstant, parseTimeToSeconds } from "@/lib/domain/slots";
import {
  enqueueLateAlert,
  enqueueLateDeskAlerts,
  enqueueStaffSchedule,
} from "./operations-automation";

/**
 * Scan-driven front-desk and operations automations A7 and A22 (Phase 5 T4).
 *
 * The due scan (lib/server/automation-scan.ts) runs these once per scheduler
 * pass; nothing is sent here, only outbox rows are queued. Every message has a
 * unique dedupe key, so a repeated pass is a duplicate, never a second send.
 *
 * `now` is always an input, so every window is testable with a fake clock.
 */

export interface OperationScanSummary {
  ruleCode: string;
  /** False when the rule is missing or the owner switched it off. */
  enabled: boolean;
  /** Candidates inside the window, before per-row checks. */
  due: number;
  enqueued: number;
  duplicates: number;
  skipped: number;
  failed: number;
}

export const OPERATION_SCAN_BATCH_SIZE = 50;

function emptySummary(ruleCode: string): OperationScanSummary {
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

function countOutcome(summary: OperationScanSummary, outcome: string): void {
  switch (outcome) {
    case "enqueued":
      summary.enqueued += 1;
      break;
    case "duplicate":
      summary.duplicates += 1;
      break;
    case "skipped":
      summary.skipped += 1;
      break;
    default:
      summary.failed += 1;
      break;
  }
}

export interface LateAlertScanSummary {
  customer: OperationScanSummary;
  desk: OperationScanSummary;
}

/**
 * A7: 10 minutes past the start with no check-in.
 *
 * Candidates are `confirmed` appointments starting in
 * `(now - grace - lookback, now - grace]`: a checked-in appointment is
 * excluded by status, and a cancelled/no-show one never matches. Staff decide
 * the no-show; this only informs the customer and the desk.
 *
 * Dedupe: `a7_late_alert:<appointment>` for the customer and
 * `a7_late_desk_alert:<appointment>:<contact>` per desk contact.
 */
export async function scanLateAlerts(input: {
  now: Date;
  batchSize?: number;
}): Promise<LateAlertScanSummary> {
  const now = input.now;
  const summary: LateAlertScanSummary = {
    customer: emptySummary(AUTOMATION_RULE.lateAlert),
    desk: emptySummary(AUTOMATION_RULE.lateDeskAlert),
  };

  const [customerRule, deskRule] = await Promise.all([
    findAutomationRuleByCode(AUTOMATION_RULE.lateAlert),
    findAutomationRuleByCode(AUTOMATION_RULE.lateDeskAlert),
  ]);

  if (customerRule.status === "error" || deskRule.status === "error") {
    summary.customer.failed += 1;
    summary.desk.failed += 1;
    return summary;
  }

  const customerEnabled = customerRule.data !== null && customerRule.data.isEnabled;
  const deskEnabled = deskRule.data !== null && deskRule.data.isEnabled;
  summary.customer.enabled = customerEnabled;
  summary.desk.enabled = deskEnabled;

  // The customer rule owns the grace window; the desk alert follows it so the
  // two messages describe the same lateness even when one rule is off.
  const grace = Math.abs(
    customerRule.data?.timingOffsetMinutes ?? LATE_ALERT_GRACE_MINUTES,
  );
  const graceMs = grace * 60_000;
  const triggerAt = new Date(now.getTime() - graceMs);
  const lookbackStart = new Date(triggerAt.getTime() - LATE_ALERT_LOOKBACK_MINUTES * 60_000);

  const candidates = await listReminderCandidates({
    statuses: ["confirmed"],
    fromIso: lookbackStart.toISOString(),
    toIso: triggerAt.toISOString(),
    limit: input.batchSize ?? OPERATION_SCAN_BATCH_SIZE,
  });

  if (candidates.status === "error") {
    summary.customer.failed += 1;
    summary.desk.failed += 1;
    return summary;
  }

  if (candidates.data.length === 0 || (!customerEnabled && !deskEnabled)) {
    return summary;
  }

  const customerIds = [...new Set(candidates.data.map((row) => row.customerId))];
  const staffIds = [...new Set(candidates.data.map((row) => row.staffId))];
  const [recipients, staffNames, deskContacts] = await Promise.all([
    listCustomerRecipients(customerIds),
    listStaffDisplayNames(staffIds),
    listDeskContacts(),
  ]);

  if (
    recipients.status === "error" ||
    staffNames.status === "error" ||
    deskContacts.status === "error"
  ) {
    summary.customer.failed += 1;
    summary.desk.failed += 1;
    return summary;
  }

  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));

  for (const candidate of candidates.data) {
    const startsMs = Date.parse(candidate.startsAt);

    if (!Number.isFinite(startsMs)) {
      summary.customer.failed += 1;
      summary.desk.failed += 1;
      continue;
    }

    const minutesLate = Math.max(grace, Math.floor((now.getTime() - startsMs) / 60_000));
    const staffName = staffNames.data[candidate.staffId] ?? "our team";
    const recipient = recipientById.get(candidate.customerId);

    if (customerEnabled) {
      summary.customer.due += 1;

      if (recipient === undefined || recipient.mobile.trim().length === 0) {
        summary.customer.skipped += 1;
      } else {
        const outcome = await enqueueLateAlert({
          appointmentId: candidate.id,
          customerId: candidate.customerId,
          startsAt: candidate.startsAt,
          staffName,
          minutesLate,
          now,
        });

        countOutcome(summary.customer, outcome);
      }
    }

    if (deskEnabled) {
      summary.desk.due += 1;

      const outcomes = await enqueueLateDeskAlerts({
        appointmentId: candidate.id,
        customerName: recipient?.fullName ?? "customer",
        startsAt: candidate.startsAt,
        staffName,
        minutesLate,
        contacts: deskContacts.data,
        now,
      });

      for (const outcome of outcomes) {
        countOutcome(summary.desk, outcome);
      }

      if (outcomes.length === 0) {
        summary.desk.skipped += 1;
      }
    }
  }

  return summary;
}

/**
 * The shop's opening wall time for a local date, or null when closed.
 *
 * A holiday row wins: closed, or its own opening time. Otherwise the shop-wide
 * working-hours row for the weekday is used; without one, the earliest staff
 * row (so a staff-only configuration still has an opening).
 */
export function shopOpeningTime(input: {
  dateKey: string;
  weekday: number;
  workingHours: readonly { staffId: string | null; weekday: number; opensAt: string }[];
  holidays: readonly { date: string; isClosed: boolean; opensAt: string | null }[];
}): string | null {
  const holiday = input.holidays.find((row) => row.date === input.dateKey);

  if (holiday !== undefined) {
    if (holiday.isClosed) {
      return null;
    }

    if (holiday.opensAt !== null) {
      return holiday.opensAt;
    }
  }

  const today = input.workingHours.filter((row) => row.weekday === input.weekday);
  const shopWide = today.filter((row) => row.staffId === null);
  const source = shopWide.length > 0 ? shopWide : today;
  // Sort by the parsed wall time, not the raw string: PostgREST returns
  // "09:00:00" while seeds use "09:00", and a lexical sort mixes them wrongly
  // (and breaks on unpadded hours). Malformed values sort last so a single
  // valid row still wins and an all-invalid day fails visibly downstream.
  const times = source
    .map((row) => row.opensAt)
    .sort((a, b) => (parseTimeToSeconds(a) ?? Infinity) - (parseTimeToSeconds(b) ?? Infinity));

  return times[0] ?? null;
}

/**
 * A22: 30 minutes before opening, each barber gets their appointments for the
 * day as one message.
 *
 * The window is `[opening - lead, opening + catchUp)`: the scheduler runs
 * every minute, so one pass normally lands before opening, and the bounded
 * two-hour catch-up means downtime around the trigger does not lose the
 * day's schedule. The dedupe key (`a22_staff_schedule:<staff>:<date>`) is
 * per staff and shop-local day, so a repeated pass - including a catch-up
 * pass after a pre-opening pass already enqueued - and a second barber's
 * message never collide. Staff with no appointments that day get nothing
 * (an empty message would also consume the day's key before a later
 * booking).
 */
export async function scanStaffSchedule(input: {
  now: Date;
  batchSize?: number;
}): Promise<OperationScanSummary> {
  const summary = emptySummary(AUTOMATION_RULE.staffSchedule);
  const now = input.now;

  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.staffSchedule);

  if (rule.status === "error") {
    summary.failed += 1;
    return summary;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return summary;
  }

  summary.enabled = true;

  const [settings, workingHours, holidays] = await Promise.all([
    getBookingSettings(),
    listWorkingHours(),
    listHolidays(),
  ]);

  if (settings.status === "error" || workingHours.status === "error" || holidays.status === "error") {
    summary.failed += 1;
    return summary;
  }

  const timeZone = settings.data.timeZone;
  const today = localDateKey(now, timeZone);
  const weekday = weekdayOf(today);

  if (today.length === 0 || weekday === null) {
    summary.failed += 1;
    return summary;
  }

  const opening = shopOpeningTime({
    dateKey: today,
    weekday,
    workingHours: workingHours.data,
    holidays: holidays.data.map((row) => ({
      date: row.date,
      isClosed: row.isClosed,
      opensAt: row.opensAt,
    })),
  });

  if (opening === null) {
    return summary;
  }

  const openingInstant = localTimeToInstant(today, opening, timeZone);

  if (openingInstant === null) {
    summary.failed += 1;
    return summary;
  }

  const leadMs =
    Math.abs(rule.data.timingOffsetMinutes ?? STAFF_SCHEDULE_LEAD_MINUTES) * 60_000;
  const triggerAt = new Date(openingInstant.getTime() - leadMs);
  const catchUpEndsAt = new Date(
    openingInstant.getTime() + STAFF_SCHEDULE_CATCH_UP_MINUTES * 60_000,
  );

  if (now.getTime() < triggerAt.getTime() || now.getTime() >= catchUpEndsAt.getTime()) {
    return summary;
  }

  const dayStart = localTimeToInstant(today, "00:00", timeZone);
  const dayEnd = localTimeToInstant(addDays(today, 1), "00:00", timeZone);

  if (dayStart === null || dayEnd === null) {
    summary.failed += 1;
    return summary;
  }

  const appointments = await listAppointmentsInRange({
    fromIso: dayStart.toISOString(),
    toIso: dayEnd.toISOString(),
    statuses: ["confirmed", "checked_in", "in_service"],
    limit: input.batchSize ?? OPERATION_SCAN_BATCH_SIZE,
  });

  if (appointments.status === "error") {
    summary.failed += 1;
    return summary;
  }

  const byStaff = new Map<string, typeof appointments.data>();

  for (const row of appointments.data) {
    const list = byStaff.get(row.staffId) ?? [];
    list.push(row);
    byStaff.set(row.staffId, list);
  }

  if (byStaff.size === 0) {
    return summary;
  }

  const staffIds = [...byStaff.keys()];
  const customerIds = [...new Set(appointments.data.map((row) => row.customerId))];
  const appointmentIds = appointments.data.map((row) => row.id);
  const [contacts, recipients, serviceLines] = await Promise.all([
    listStaffContacts(staffIds),
    listCustomerRecipients(customerIds),
    listAppointmentServiceLines(appointmentIds),
  ]);

  if (
    contacts.status === "error" ||
    recipients.status === "error" ||
    serviceLines.status === "error"
  ) {
    summary.failed += 1;
    return summary;
  }

  const contactById = new Map(contacts.data.map((row) => [row.id, row]));
  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));
  const servicesByAppointment = new Map<string, string[]>();

  for (const line of serviceLines.data) {
    const list = servicesByAppointment.get(line.appointmentId) ?? [];
    list.push(line.serviceName);
    servicesByAppointment.set(line.appointmentId, list);
  }

  for (const [staffId, rows] of byStaff) {
    summary.due += 1;
    const staff = contactById.get(staffId);

    if (staff === undefined) {
      summary.skipped += 1;
      continue;
    }

    const outcome = await enqueueStaffSchedule({
      staff,
      dateKey: today,
      dateLabel: formatDateKey(today),
      appointments: rows.map((row) => ({
        startsAt: row.startsAt,
        customerName: recipientById.get(row.customerId)?.fullName ?? "Customer",
        services: (servicesByAppointment.get(row.id) ?? []).join(" + "),
        status: row.status,
      })),
      now,
    });

    countOutcome(summary, outcome);
  }

  return summary;
}
