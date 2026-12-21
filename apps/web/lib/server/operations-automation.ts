import { epochSeconds, messageKeys } from "@/lib/automation/keys";
import { AUTOMATION_RULE } from "@/lib/automation/rules";
import {
  listAppointmentsInRange,
  listCustomerRecipients,
  listDeskContacts,
  type DeskContactRecord,
  type StaffContactRecord,
} from "@/lib/data/automation";
import { findStaffName } from "@/lib/data/booking";
import { enqueueNotification, findAutomationRuleByCode, type MessageChannel } from "@/lib/data/outbox";
import { formatTimeInZone } from "@/lib/datetime";
import { absoluteUrl } from "@/lib/seo";
import { shop } from "@/lib/shop";
import {
  formatInstant,
  recordAutomationEnqueueFailure,
  resolveRuleMessage,
  shopTimeZone,
  type AutomationEnqueueFailure,
  type AutomationEnqueueOutcome,
} from "./automation-message";

/**
 * Front-desk and operations messages A6, A7, A9, A10 and A22 (Phase 5 T4).
 *
 * Every function only *enqueues* outbox rows; the worker sends them and
 * re-checks status, consent and the rule's on/off switch just before sending
 * (lib/server/outbox-worker.ts, docs/SPEC.md §8). Each message has a unique
 * dedupe key (lib/automation/keys.ts), so a retried trigger inserts nothing
 * new.
 *
 * Best effort by design: a queue or booking action that already succeeded
 * must never fail because a message could not be queued. Failures are
 * reported in the return value, never thrown, and are also written to the
 * audit log (`automation.enqueue_failed`) so they are not silently dropped
 * by callers that only count outcomes.
 *
 * ## Channel routing
 *
 * Customer messages go to the customer's mobile (WhatsApp). Staff/owner
 * messages go to the staff contact: WhatsApp when a mobile exists, email
 * otherwise (lib/automation/channels.ts owns the final send-time route).
 */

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

async function enqueueOrFail(input: Parameters<typeof enqueueNotification>[0]) {
  try {
    return await enqueueNotification(input);
  } catch {
    return { status: "error" } as const;
  }
}

/**
 * The rule's on/off switch: its stored value when the rule exists, false
 * when the rule row is missing (fail closed - not configured, matching the
 * scans and the worker), and null when it cannot be read. The worker
 * re-checks it before sending anyway.
 */
async function ruleEnabled(code: string): Promise<boolean | null> {
  const rule = await findAutomationRuleByCode(code);

  if (rule.status === "error") {
    return null;
  }

  return rule.data !== null && rule.data.isEnabled;
}

/** Audits a failed enqueue outcome; enqueued/duplicate/skipped pass through. */
async function auditIfFailed(
  outcome: AutomationEnqueueOutcome,
  failure: Omit<AutomationEnqueueFailure, "errorCode"> & { errorCode?: string },
): Promise<AutomationEnqueueOutcome> {
  if (outcome === "failed") {
    await recordAutomationEnqueueFailure({
      ...failure,
      errorCode: failure.errorCode ?? "enqueue_failed",
    });
  }

  return outcome;
}

function outcomeOf(result: { status: "ok"; data: { inserted: boolean } } | { status: "error" }): AutomationEnqueueOutcome {
  if (result.status === "error") {
    return "failed";
  }

  return result.data.inserted ? "enqueued" : "duplicate";
}

// ---------------------------------------------------------------------------
// A6: waitlist fill
// ---------------------------------------------------------------------------

export interface WaitlistOfferInput {
  waitlistId: string;
  customerId: string;
  /** The hold appointment that reserves the freed slot (the slot key). */
  offeredAppointmentId: string;
  /** The freed slot's start. */
  startsAt: string;
  /** When the hold expires: the claim deadline. */
  claimExpiresAt: string;
  claimMinutes: number;
  now: Date;
}

/**
 * A6: the "a chair opened" message for the waitlist entry a freed slot was
 * offered to. The offer itself (the 15-minute hold and the `offered` status)
 * is made by offerFreedSlot (lib/server/queue.ts); this only queues the text.
 */
export async function enqueueWaitlistOffer(
  input: WaitlistOfferInput,
): Promise<AutomationEnqueueOutcome> {
  try {
    const [enabled, recipients, message, timeZone] = await Promise.all([
      ruleEnabled(AUTOMATION_RULE.waitlistOffer),
      listCustomerRecipients([input.customerId]),
      resolveRuleMessage(AUTOMATION_RULE.waitlistOffer, AUTOMATION_RULE.waitlistOffer),
      shopTimeZone(),
    ]);

    if (enabled === null) {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.offeredAppointmentId,
        appointmentId: input.offeredAppointmentId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.waitlistOffer,
        dedupeKey: messageKeys.waitlistOffer(input.offeredAppointmentId, input.waitlistId),
        errorCode: "rule_read_failed",
      });

      return "failed";
    }

    // Missing or switched-off rule: not configured/disabled, never queued.
    if (!enabled) {
      return "skipped";
    }

    if (recipients.status === "error" || message.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.offeredAppointmentId,
        appointmentId: input.offeredAppointmentId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.waitlistOffer,
        dedupeKey: messageKeys.waitlistOffer(input.offeredAppointmentId, input.waitlistId),
        errorCode: "prerequisite_failed",
      });

      return "failed";
    }

    const customer = recipients.data[0];

    if (customer === undefined || customer.mobile.trim().length === 0) {
      return "skipped";
    }

    const enqueued = await enqueueOrFail({
      dedupeKey: messageKeys.waitlistOffer(input.offeredAppointmentId, input.waitlistId),
      customerId: customer.id,
      appointmentId: input.offeredAppointmentId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: customer.mobile,
      // Template values use the template's own variable names
      // (message_templates.variables): one vocabulary, no alias guessing.
      payload: {
        startsAt: input.startsAt,
        offer_time: formatInstant(input.startsAt, timeZone),
        claim_deadline: formatInstant(input.claimExpiresAt, timeZone),
        claim_minutes: input.claimMinutes,
        shop_phone: shop.phoneDisplay,
      },
      scheduledAt: input.now.toISOString(),
    });

    return await auditIfFailed(outcomeOf(enqueued), {
      entityTable: "appointments",
      entityId: input.offeredAppointmentId,
      appointmentId: input.offeredAppointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.waitlistOffer,
      dedupeKey: messageKeys.waitlistOffer(input.offeredAppointmentId, input.waitlistId),
    });
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "appointments",
      entityId: input.offeredAppointmentId,
      appointmentId: input.offeredAppointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.waitlistOffer,
      dedupeKey: messageKeys.waitlistOffer(input.offeredAppointmentId, input.waitlistId),
      errorCode: "enqueue_exception",
    });

    return "failed";
  }
}

// ---------------------------------------------------------------------------
// A9: queue update ("you are next")
// ---------------------------------------------------------------------------

export interface QueueNextInput {
  entryId: string;
  /** The active entry immediately ahead; it makes the key unique per advance. */
  aheadEntryId: string;
  customerId: string;
  ticket: string;
  position: number;
  now: Date;
}

/** A9: "you are next" for one waiting walk-in with exactly one person ahead. */
export async function enqueueQueueNext(
  input: QueueNextInput,
): Promise<AutomationEnqueueOutcome> {
  try {
    const [enabled, recipients, message] = await Promise.all([
      ruleEnabled(AUTOMATION_RULE.queueNext),
      listCustomerRecipients([input.customerId]),
      resolveRuleMessage(AUTOMATION_RULE.queueNext, AUTOMATION_RULE.queueNext),
    ]);

    if (enabled === null) {
      await recordAutomationEnqueueFailure({
        entityTable: "walkin_queue",
        entityId: input.entryId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.queueNext,
        dedupeKey: messageKeys.queueNext(input.entryId, input.aheadEntryId),
        errorCode: "rule_read_failed",
      });

      return "failed";
    }

    if (!enabled) {
      return "skipped";
    }

    if (recipients.status === "error" || message.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "walkin_queue",
        entityId: input.entryId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.queueNext,
        dedupeKey: messageKeys.queueNext(input.entryId, input.aheadEntryId),
        errorCode: "prerequisite_failed",
      });

      return "failed";
    }

    const customer = recipients.data[0];

    if (customer === undefined || customer.mobile.trim().length === 0) {
      return "skipped";
    }

    const enqueued = await enqueueOrFail({
      dedupeKey: messageKeys.queueNext(input.entryId, input.aheadEntryId),
      customerId: customer.id,
      appointmentId: null,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: customer.mobile,
      payload: {
        ticket: input.ticket,
        position: input.position,
      },
      scheduledAt: input.now.toISOString(),
    });

    return await auditIfFailed(outcomeOf(enqueued), {
      entityTable: "walkin_queue",
      entityId: input.entryId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.queueNext,
      dedupeKey: messageKeys.queueNext(input.entryId, input.aheadEntryId),
    });
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "walkin_queue",
      entityId: input.entryId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.queueNext,
      dedupeKey: messageKeys.queueNext(input.entryId, input.aheadEntryId),
      errorCode: "enqueue_exception",
    });

    return "failed";
  }
}

// ---------------------------------------------------------------------------
// A7: late alert
// ---------------------------------------------------------------------------

export interface LateAlertInput {
  appointmentId: string;
  customerId: string;
  startsAt: string;
  staffName: string;
  minutesLate: number;
  now: Date;
}

/** A7: the polite late note to the customer. Once per appointment. */
export async function enqueueLateAlert(
  input: LateAlertInput,
): Promise<AutomationEnqueueOutcome> {
  try {
    const [enabled, recipients, message] = await Promise.all([
      ruleEnabled(AUTOMATION_RULE.lateAlert),
      listCustomerRecipients([input.customerId]),
      resolveRuleMessage(AUTOMATION_RULE.lateAlert, AUTOMATION_RULE.lateAlert),
    ]);

    if (enabled === null) {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.appointmentId,
        appointmentId: input.appointmentId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.lateAlert,
        dedupeKey: messageKeys.lateAlert(input.appointmentId),
        errorCode: "rule_read_failed",
      });

      return "failed";
    }

    if (!enabled) {
      return "skipped";
    }

    if (recipients.status === "error" || message.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.appointmentId,
        appointmentId: input.appointmentId,
        customerId: input.customerId,
        ruleCode: AUTOMATION_RULE.lateAlert,
        dedupeKey: messageKeys.lateAlert(input.appointmentId),
        errorCode: "prerequisite_failed",
      });

      return "failed";
    }

    const customer = recipients.data[0];

    if (customer === undefined || customer.mobile.trim().length === 0) {
      return "skipped";
    }

    const enqueued = await enqueueOrFail({
      dedupeKey: messageKeys.lateAlert(input.appointmentId),
      customerId: customer.id,
      appointmentId: input.appointmentId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: customer.mobile,
      payload: {
        startsAt: input.startsAt,
        staff_name: input.staffName,
        minutes_late: input.minutesLate,
        shop_phone: shop.phoneDisplay,
        manage_url: absoluteUrl("/my-bookings"),
      },
      scheduledAt: input.now.toISOString(),
    });

    return await auditIfFailed(outcomeOf(enqueued), {
      entityTable: "appointments",
      entityId: input.appointmentId,
      appointmentId: input.appointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.lateAlert,
      dedupeKey: messageKeys.lateAlert(input.appointmentId),
    });
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "appointments",
      entityId: input.appointmentId,
      appointmentId: input.appointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.lateAlert,
      dedupeKey: messageKeys.lateAlert(input.appointmentId),
      errorCode: "enqueue_exception",
    });

    return "failed";
  }
}

export interface LateDeskAlertInput {
  appointmentId: string;
  customerName: string;
  startsAt: string;
  staffName: string;
  minutesLate: number;
  /** Owner/receptionist contacts; the scan reads them once per pass. */
  contacts: readonly DeskContactRecord[];
  now: Date;
}

/**
 * A7: the late-arrival alert to the desk/owner. One row per reachable contact
 * (`a7_late_desk_alert:<appointment>:<contact>`), so two desks both see it and
 * a retry sends neither twice.
 */
export async function enqueueLateDeskAlerts(
  input: LateDeskAlertInput,
): Promise<AutomationEnqueueOutcome[]> {
  try {
    const [enabled, message] = await Promise.all([
      ruleEnabled(AUTOMATION_RULE.lateDeskAlert),
      resolveRuleMessage(AUTOMATION_RULE.lateDeskAlert, AUTOMATION_RULE.lateDeskAlert),
    ]);

    if (enabled === null) {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.appointmentId,
        appointmentId: input.appointmentId,
        ruleCode: AUTOMATION_RULE.lateDeskAlert,
        recipientKind: "desk",
        errorCode: "rule_read_failed",
      });

      return input.contacts.map(() => "failed");
    }

    if (!enabled) {
      return input.contacts.map(() => "skipped");
    }

    if (message.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: input.appointmentId,
        appointmentId: input.appointmentId,
        ruleCode: AUTOMATION_RULE.lateDeskAlert,
        recipientKind: "desk",
        errorCode: "prerequisite_failed",
      });

      return input.contacts.map(() => "failed");
    }

    const outcomes: AutomationEnqueueOutcome[] = [];

    for (const contact of input.contacts) {
      const route = contactRoute(contact);

      if (route === null) {
        outcomes.push("skipped");
        continue;
      }

      const enqueued = await enqueueOrFail({
        dedupeKey: messageKeys.lateDeskAlert(input.appointmentId, contact.id),
        customerId: null,
        appointmentId: input.appointmentId,
        templateId: message.data.templateId,
        channel: route.channel,
        recipient: route.recipient,
        payload: {
          startsAt: input.startsAt,
          staff_name: input.staffName,
          customer_name: input.customerName,
          minutes_late: input.minutesLate,
        },
        scheduledAt: input.now.toISOString(),
      });

      outcomes.push(
        await auditIfFailed(outcomeOf(enqueued), {
          entityTable: "appointments",
          entityId: input.appointmentId,
          appointmentId: input.appointmentId,
          ruleCode: AUTOMATION_RULE.lateDeskAlert,
          dedupeKey: messageKeys.lateDeskAlert(input.appointmentId, contact.id),
          recipientKind: "desk",
        }),
      );
    }

    return outcomes;
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "appointments",
      entityId: input.appointmentId,
      appointmentId: input.appointmentId,
      ruleCode: AUTOMATION_RULE.lateDeskAlert,
      recipientKind: "desk",
      errorCode: "enqueue_exception",
    });

    return input.contacts.map(() => "failed");
  }
}

// ---------------------------------------------------------------------------
// A22: staff schedule
// ---------------------------------------------------------------------------

export interface StaffScheduleAppointment {
  startsAt: string;
  customerName: string;
  services: string;
  status: string;
}

/** A22: one barber's day, as a single message. Once per staff and date. */
export async function enqueueStaffSchedule(input: {
  staff: StaffContactRecord;
  /** Shop-local date key (YYYY-MM-DD) the schedule is for. */
  dateKey: string;
  dateLabel: string;
  appointments: readonly StaffScheduleAppointment[];
  now: Date;
}): Promise<AutomationEnqueueOutcome> {
  try {
    const [enabled, message, timeZone] = await Promise.all([
      ruleEnabled(AUTOMATION_RULE.staffSchedule),
      resolveRuleMessage(AUTOMATION_RULE.staffSchedule, AUTOMATION_RULE.staffSchedule),
      shopTimeZone(),
    ]);

    if (enabled === null) {
      await recordAutomationEnqueueFailure({
        entityTable: "staff",
        entityId: input.staff.id,
        ruleCode: AUTOMATION_RULE.staffSchedule,
        dedupeKey: messageKeys.staffSchedule(input.staff.id, input.dateKey),
        errorCode: "rule_read_failed",
      });

      return "failed";
    }

    if (!enabled) {
      return "skipped";
    }

    if (message.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "staff",
        entityId: input.staff.id,
        ruleCode: AUTOMATION_RULE.staffSchedule,
        dedupeKey: messageKeys.staffSchedule(input.staff.id, input.dateKey),
        errorCode: "prerequisite_failed",
      });

      return "failed";
    }

    const route = contactRoute(input.staff);

    if (route === null) {
      return "skipped";
    }

    const lines = input.appointments.map((appointment) => {
      const time = formatTimeInZone(appointment.startsAt, timeZone);
      const services = appointment.services.length === 0 ? "" : ` (${appointment.services})`;

      return `${time} ${appointment.customerName}${services}`;
    });

    const enqueued = await enqueueOrFail({
      dedupeKey: messageKeys.staffSchedule(input.staff.id, input.dateKey),
      customerId: null,
      appointmentId: null,
      templateId: message.data.templateId,
      channel: route.channel,
      recipient: route.recipient,
      payload: {
        staff_name: input.staff.displayName,
        schedule_date: input.dateLabel,
        appointment_count: input.appointments.length,
        schedule_lines: lines.join("\n"),
      },
      scheduledAt: input.now.toISOString(),
    });

    return await auditIfFailed(outcomeOf(enqueued), {
      entityTable: "staff",
      entityId: input.staff.id,
      ruleCode: AUTOMATION_RULE.staffSchedule,
      dedupeKey: messageKeys.staffSchedule(input.staff.id, input.dateKey),
    });
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "staff",
      entityId: input.staff.id,
      ruleCode: AUTOMATION_RULE.staffSchedule,
      dedupeKey: messageKeys.staffSchedule(input.staff.id, input.dateKey),
      errorCode: "enqueue_exception",
    });

    return "failed";
  }
}

// ---------------------------------------------------------------------------
// A10: barber absence
// ---------------------------------------------------------------------------

export interface BarberAbsenceInput {
  /** The time_off row identity; when absent the start instant identifies it. */
  timeOffId?: string | null;
  staffId: string;
  startsAt: string;
  endsAt: string;
  now: Date;
}

export interface BarberAbsenceOutcomes {
  /** Confirmed, not-started appointments overlapping the absence. */
  affected: number;
  /** Customer offers queued (or already queued). */
  offered: number;
  /** Affected appointments whose customer could not be reached. */
  unresolved: number;
  /** Owner summary rows queued (or already queued). */
  ownerAlerts: number;
}

const ABSENCE_BATCH_LIMIT = 100;

/**
 * A10: a barber's time off was added. Finds the confirmed appointments it
 * affects and queues an offer (another barber or time) to each customer, then
 * a summary to the owner/desk that lists the ones no message could reach.
 *
 * There is no admin write path for time off yet (Phase 6), so this is the
 * documented service function a future route calls after inserting the row.
 * Idempotent: the absence identity in the dedupe keys makes a retry a set of
 * duplicates, never a second send.
 */
export async function runBarberAbsenceAutomation(
  input: BarberAbsenceInput,
): Promise<BarberAbsenceOutcomes> {
  const outcomes: BarberAbsenceOutcomes = {
    affected: 0,
    offered: 0,
    unresolved: 0,
    ownerAlerts: 0,
  };

  try {
    const startEpoch = epochSeconds(input.startsAt);
    const absenceKey =
      input.timeOffId ?? (startEpoch === null ? input.startsAt : String(startEpoch));
    const [staffName, timeZone, affected] = await Promise.all([
      findStaffName(input.staffId),
      shopTimeZone(),
      listAppointmentsInRange({
        staffId: input.staffId,
        fromIso: input.startsAt,
        toIso: input.endsAt,
        statuses: ["confirmed"],
        limit: ABSENCE_BATCH_LIMIT,
      }),
    ]);

    if (affected.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "staff",
        entityId: input.staffId,
        ruleCode: AUTOMATION_RULE.barberAbsence,
        errorCode: "prerequisite_failed",
      });

      return outcomes;
    }

    const nowMs = input.now.getTime();
    const rows = affected.data.filter(
      (row) => row.status === "confirmed" && Date.parse(row.startsAt) >= nowMs,
    );
    outcomes.affected = rows.length;

    if (rows.length === 0) {
      return outcomes;
    }

    const barber = staffName.status === "ok" ? (staffName.data ?? "your barber") : "your barber";
    const customerIds = [...new Set(rows.map((row) => row.customerId))];
    const [recipients, customerMessage, customerEnabled] = await Promise.all([
      listCustomerRecipients(customerIds),
      resolveRuleMessage(AUTOMATION_RULE.barberAbsence, AUTOMATION_RULE.barberAbsence),
      ruleEnabled(AUTOMATION_RULE.barberAbsence),
    ]);

    if (
      recipients.status === "error" ||
      customerMessage.status === "error" ||
      customerEnabled === null
    ) {
      // Missing/disabled is "not configured" (the per-row branch below owns
      // the message for a disabled rule); a read failure is audited.
      if (customerEnabled === null || customerEnabled === true) {
        await recordAutomationEnqueueFailure({
          entityTable: "staff",
          entityId: input.staffId,
          ruleCode: AUTOMATION_RULE.barberAbsence,
          errorCode: customerEnabled === null ? "rule_read_failed" : "prerequisite_failed",
        });
      }

      outcomes.unresolved = rows.length;
      return outcomes;
    }

    const recipientById = new Map(recipients.data.map((row) => [row.id, row]));
    const unresolvedLines: string[] = [];

    for (const row of rows) {
      const customer = recipientById.get(row.customerId);
      const time = formatInstant(row.startsAt, timeZone);

      if (!customerEnabled) {
        outcomes.unresolved += 1;
        unresolvedLines.push(
          `${time} - ${customer?.fullName ?? "customer"}: A10 is switched off`,
        );
        continue;
      }

      if (customer === undefined || customer.mobile.trim().length === 0) {
        outcomes.unresolved += 1;
        unresolvedLines.push(`${time} - ${customer?.fullName ?? "customer"}: no mobile number`);
        continue;
      }

      const enqueued = await enqueueOrFail({
        dedupeKey: messageKeys.barberAbsence(row.id, absenceKey),
        customerId: customer.id,
        appointmentId: row.id,
        templateId: customerMessage.data.templateId,
        channel: customerMessage.data.channel,
        recipient: customer.mobile,
        payload: {
          startsAt: row.startsAt,
          staff_name: barber,
          manage_url: absoluteUrl("/my-bookings"),
          shop_phone: shop.phoneDisplay,
        },
        scheduledAt: input.now.toISOString(),
      });

      const outcome = await auditIfFailed(outcomeOf(enqueued), {
        entityTable: "appointments",
        entityId: row.id,
        appointmentId: row.id,
        customerId: customer.id,
        ruleCode: AUTOMATION_RULE.barberAbsence,
        dedupeKey: messageKeys.barberAbsence(row.id, absenceKey),
      });

      if (outcome === "enqueued" || outcome === "duplicate") {
        outcomes.offered += 1;
      } else {
        outcomes.unresolved += 1;
        unresolvedLines.push(`${time} - ${customer.fullName}: offer not queued (${outcome})`);
      }
    }

    const [desk, ownerMessage, ownerEnabled] = await Promise.all([
      listDeskContacts(),
      resolveRuleMessage(AUTOMATION_RULE.barberAbsenceOwner, AUTOMATION_RULE.barberAbsenceOwner),
      ruleEnabled(AUTOMATION_RULE.barberAbsenceOwner),
    ]);

    if (
      desk.status === "error" ||
      ownerMessage.status === "error" ||
      ownerEnabled === null ||
      !ownerEnabled
    ) {
      // A missing/disabled owner rule is "not configured", not a failure to
      // audit; a read failure is.
      if (
        ownerEnabled === null ||
        (ownerEnabled && (desk.status === "error" || ownerMessage.status === "error"))
      ) {
        await recordAutomationEnqueueFailure({
          entityTable: "staff",
          entityId: input.staffId,
          ruleCode: AUTOMATION_RULE.barberAbsenceOwner,
          errorCode: ownerEnabled === null ? "rule_read_failed" : "prerequisite_failed",
        });
      }

      return outcomes;
    }

    const absencePeriod = `${formatInstant(input.startsAt, timeZone)} to ${formatInstant(
      input.endsAt,
      timeZone,
    )}`;
    const unresolvedText =
      unresolvedLines.length === 0
        ? "none - every customer was offered another barber or time"
        : unresolvedLines.join("\n");

    for (const contact of desk.data) {
      const route = contactRoute(contact);

      if (route === null) {
        continue;
      }

      const enqueued = await enqueueOrFail({
        dedupeKey: messageKeys.barberAbsenceOwner(absenceKey, contact.id),
        customerId: null,
        appointmentId: null,
        templateId: ownerMessage.data.templateId,
        channel: route.channel,
        recipient: route.recipient,
        payload: {
          staff_name: barber,
          absence_period: absencePeriod,
          affected_count: rows.length,
          unresolved_lines: unresolvedText,
        },
        scheduledAt: input.now.toISOString(),
      });

      const outcome = await auditIfFailed(outcomeOf(enqueued), {
        entityTable: "staff",
        entityId: input.staffId,
        ruleCode: AUTOMATION_RULE.barberAbsenceOwner,
        dedupeKey: messageKeys.barberAbsenceOwner(absenceKey, contact.id),
        recipientKind: "desk",
      });

      if (outcome === "enqueued" || outcome === "duplicate") {
        outcomes.ownerAlerts += 1;
      }
    }

    return outcomes;
  } catch {
    await recordAutomationEnqueueFailure({
      entityTable: "staff",
      entityId: input.staffId,
      ruleCode: AUTOMATION_RULE.barberAbsence,
      errorCode: "enqueue_exception",
    });

    return outcomes;
  }
}
