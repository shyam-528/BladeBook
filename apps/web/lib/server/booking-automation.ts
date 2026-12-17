import { bookingChangeKeyPart, messageKeys, type BookingChangeKind } from "@/lib/automation/keys";
import { AUTOMATION_RULE } from "@/lib/automation/rules";
import {
  cancelPendingMessages,
  findStaffContact,
  listPendingMessages,
} from "@/lib/data/automation";
import {
  findAppointmentById,
  findCustomerById,
  findStaffName,
  listAppointmentServices,
} from "@/lib/data/booking";
import { enqueueNotification, type MessageChannel } from "@/lib/data/outbox";
import { absoluteUrl } from "@/lib/seo";
import {
  formatInstant,
  resolveRuleMessage,
  shopTimeZone,
  type AutomationEnqueueOutcome,
} from "./automation-message";

/**
 * Booking lifecycle messages A1 and A4 (Phase 5 T3).
 *
 * These functions only *enqueue* outbox rows; the worker sends them
 * (lib/server/outbox-worker.ts). Every message has a unique key
 * (lib/automation/keys.ts), so a retried confirm, reschedule or cancel inserts
 * nothing new (docs/SPEC.md §8).
 *
 * Best effort by design: a booking that already exists must never fail because
 * a message could not be queued. Failures are reported in the return value for
 * the caller's tests, not thrown. The outbox write is a separate request from
 * the booking write (there is no cross-request transaction over the REST
 * layer), so a crash in between loses the message; dedupe keys make a retry
 * safe, never duplicate.
 *
 * ## Links
 *
 * There is no tokenized manage page in this product phase: the manage path is
 * My bookings (/my-bookings), signed in with the same mobile and OTP. Every
 * message therefore carries that link. The calendar file link can only be
 * built while the raw manage token is known (the confirm response); later
 * messages (the due scan, the payment webhook) only have its hash and leave
 * the calendar line empty.
 */

export interface BookingConfirmationInput {
  appointmentId: string;
  customerId: string;
  /** Raw manage token, only known right after the confirm created it. */
  manageToken?: string | null;
  now: Date;
}

export interface BookingChangeInput {
  appointmentId: string;
  customerId: string;
  change: BookingChangeKind;
  /** The start the booking had before this change. */
  previousStartsAt: string;
  now: Date;
}

export interface BookingChangeOutcomes {
  /** Pending A2/A3 rows moved to `cancelled` before the notice was queued. */
  superseded: number;
  customer: AutomationEnqueueOutcome;
  barber: AutomationEnqueueOutcome;
}

function servicesSummary(lines: readonly { serviceName: string }[]): string {
  const names = lines.map((line) => line.serviceName);

  return names.length === 0 ? "Barber services" : names.join(" + ");
}

/**
 * A1: the confirmation after a booking is confirmed (pay at shop, waitlist
 * claim) or after a verified payment confirms it. One per appointment.
 */
export async function enqueueBookingConfirmation(
  input: BookingConfirmationInput,
): Promise<AutomationEnqueueOutcome> {
  try {
    return await enqueueConfirmation(input);
  } catch {
    return "failed";
  }
}

async function enqueueConfirmation(
  input: BookingConfirmationInput,
): Promise<AutomationEnqueueOutcome> {
  const appointment = await findAppointmentById(input.appointmentId);

  if (appointment.status === "error" || appointment.data === null) {
    return "failed";
  }

  const row = appointment.data;

  if (row.status !== "confirmed" && row.status !== "checked_in") {
    return "skipped";
  }

  const [customer, services, staffName, message] = await Promise.all([
    findCustomerById(input.customerId),
    listAppointmentServices(row.id),
    findStaffName(row.staffId),
    resolveRuleMessage(AUTOMATION_RULE.bookingConfirmation, AUTOMATION_RULE.bookingConfirmation),
  ]);

  if (
    customer.status === "error" ||
    customer.data === null ||
    customer.data.mobile.trim().length === 0 ||
    services.status === "error" ||
    message.status === "error"
  ) {
    return "failed";
  }

  const manageUrl = absoluteUrl("/my-bookings");
  const calendarLine =
    input.manageToken === null || input.manageToken === undefined
      ? ""
      : `Add to calendar: ${absoluteUrl(
          `/api/v1/bookings/${row.id}/calendar.ics?token=${encodeURIComponent(input.manageToken)}`,
        )}`;

  const enqueued = await enqueueNotification({
    dedupeKey: messageKeys.bookingConfirmation(row.id),
    customerId: customer.data.id,
    appointmentId: row.id,
    templateId: message.data.templateId,
    channel: message.data.channel,
    recipient: customer.data.mobile,
    // Template values use the template's own variable names
    // (message_templates.variables), so a render can never miss a placeholder
    // because of a second, camelCase vocabulary.
    payload: {
      appointmentId: row.id,
      startsAt: row.startsAt,
      staff_name: staffName.status === "ok" ? (staffName.data ?? "our team") : "our team",
      services: servicesSummary(services.data),
      amountPaise: row.pricePaise,
      manage_url: manageUrl,
      calendar_line: calendarLine,
    },
    scheduledAt: input.now.toISOString(),
  });

  if (enqueued.status === "error") {
    return "failed";
  }

  return enqueued.data.inserted ? "enqueued" : "duplicate";
}

/**
 * A4: after a reschedule or cancel, replace the old reminders and tell the
 * customer and the barber. The customer row needs consent; the barber row is
 * an operational notice routed to the barber's mobile (or email).
 */
export async function enqueueBookingChangeNotice(
  input: BookingChangeInput,
): Promise<BookingChangeOutcomes> {
  const superseded = await supersedePendingReminders(input.appointmentId);
  const timeZone = await shopTimeZone();

  try {
    const [customer, barber] = await Promise.all([
      enqueueChangeMessage(input, "customer", timeZone),
      enqueueChangeMessage(input, "barber", timeZone),
    ]);

    return { superseded, customer, barber };
  } catch {
    return { superseded, customer: "failed", barber: "failed" };
  }
}

/** A2/A3 rows queued for this appointment, in any state a worker has not claimed. */
export async function supersedePendingReminders(appointmentId: string): Promise<number> {
  const pending = await listPendingMessages(appointmentId);

  if (pending.status === "error") {
    return 0;
  }

  const reminderPrefixes = [
    `${AUTOMATION_RULE.dayBeforeReminder}:`,
    `${AUTOMATION_RULE.finalReminder}:`,
  ];
  const ids = pending.data
    .filter((row) => reminderPrefixes.some((prefix) => row.dedupeKey.startsWith(prefix)))
    .map((row) => row.id);

  if (ids.length === 0) {
    return 0;
  }

  const cancelled = await cancelPendingMessages({
    ids,
    reason: "superseded_by_booking_change",
  });

  return cancelled.status === "ok" ? cancelled.data : 0;
}

async function enqueueChangeMessage(
  input: BookingChangeInput,
  recipient: "customer" | "barber",
  timeZone: string,
): Promise<AutomationEnqueueOutcome> {
  const appointment = await findAppointmentById(input.appointmentId);

  if (appointment.status === "error" || appointment.data === null) {
    return "failed";
  }

  const row = appointment.data;
  const previous = formatInstant(input.previousStartsAt, timeZone);
  const current = formatInstant(row.startsAt, timeZone);
  const changePart = bookingChangeKeyPart(input.change, row.startsAt, input.now);

  if (recipient === "customer") {
    const [customer, staffName, message] = await Promise.all([
      findCustomerById(input.customerId),
      findStaffName(row.staffId),
      resolveRuleMessage(AUTOMATION_RULE.bookingChange, AUTOMATION_RULE.bookingChange),
    ]);

    if (
      customer.status === "error" ||
      customer.data === null ||
      customer.data.mobile.trim().length === 0 ||
      message.status === "error"
    ) {
      return "failed";
    }

    const barber = staffName.status === "ok" ? staffName.data : null;
    const changeSummary =
      input.change === "rescheduled"
        ? `your HoneyGlow booking moved from ${previous} to ${current}${barber === null ? "" : ` with ${barber}`}.`
        : `your HoneyGlow booking on ${previous} was cancelled.`;

    const enqueued = await enqueueNotification({
      dedupeKey: messageKeys.bookingChange(row.id, changePart),
      customerId: customer.data.id,
      appointmentId: row.id,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: customer.data.mobile,
      payload: {
        appointmentId: row.id,
        startsAt: row.startsAt,
        previousStartsAt: input.previousStartsAt,
        changeType: input.change,
        change_summary: changeSummary,
        staff_name: barber ?? "our team",
        manage_url: absoluteUrl("/my-bookings"),
      },
      scheduledAt: input.now.toISOString(),
    });

    if (enqueued.status === "error") {
      return "failed";
    }

    return enqueued.data.inserted ? "enqueued" : "duplicate";
  }

  const [staff, customer, message] = await Promise.all([
    findStaffContact(row.staffId),
    findCustomerById(input.customerId),
    resolveRuleMessage(AUTOMATION_RULE.barberChange, AUTOMATION_RULE.barberChange),
  ]);

  if (
    staff.status === "error" ||
    staff.data === null ||
    customer.status === "error" ||
    customer.data === null ||
    message.status === "error"
  ) {
    return "failed";
  }

  const mobile = staff.data.mobile?.trim() ?? "";
  const email = staff.data.email?.trim() ?? "";
  const recipientAddress = mobile.length > 0 ? mobile : email;
  const channel: MessageChannel = mobile.length > 0 ? "whatsapp" : "email";

  if (recipientAddress.length === 0) {
    // No way to reach the barber: recorded as skipped, never sent to a guess.
    return "skipped";
  }

  const customerName = customer.data.fullName;
  const changeSummary =
    input.change === "rescheduled"
      ? `${customerName}'s booking moved from ${previous} to ${current}.`
      : `${customerName}'s booking on ${previous} was cancelled.`;

  const enqueued = await enqueueNotification({
    dedupeKey: messageKeys.barberChange(row.id, changePart),
    // The barber is not a customer: no customer consent applies (the worker
    // treats this owner-audience rule as operational).
    customerId: null,
    appointmentId: row.id,
    templateId: message.data.templateId,
    channel,
    recipient: recipientAddress,
    payload: {
      appointmentId: row.id,
      startsAt: row.startsAt,
      previousStartsAt: input.previousStartsAt,
      changeType: input.change,
      change_summary: changeSummary,
      staff_name: staff.data.displayName,
      customer_name: customerName,
    },
    scheduledAt: input.now.toISOString(),
  });

  if (enqueued.status === "error") {
    return "failed";
  }

  return enqueued.data.inserted ? "enqueued" : "duplicate";
}
