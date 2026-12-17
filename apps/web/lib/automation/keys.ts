/**
 * Outbox message keys (Phase 5 T1, extended in T3).
 *
 * The dedupe key is the unique message key from docs/SPEC.md §8: it starts
 * with the automation rule code, then the appointment (or `none`) and the
 * entity that caused the message, e.g.
 * `a12_payment_receipt:<appointment>:<payment>`.
 *
 * The worker resolves the rule (its on/off switch) from this prefix. A key
 * without a rule prefix is still processed: the message itself carries
 * everything needed to send it.
 *
 * ## Booking keys (T3)
 *
 * - A1 is once per appointment: a confirmation is not repeated, even after a
 *   reschedule (A4 tells the customer about the change instead).
 * - A2/A3 carry the start instant in seconds, so a rescheduled appointment
 *   gets a new key for its new time; the old rows are superseded by A4.
 * - A4 carries what changed: `rescheduled:<new start>` or `cancelled`. A
 *   retried request computes the same key and inserts nothing new.
 *
 * ## Front-desk and operations keys (T4)
 *
 * - A6 is once per freed slot and waitlist entry: the hold appointment is the
 *   slot key, so a second offer for the same slot to the same customer is the
 *   same message.
 * - A7 is once per appointment for the customer note and once per appointment
 *   and desk contact for the staff alert.
 * - A9 is once per queue entry and per person ahead: when that person is no
 *   longer ahead, a later "you are next" would be a different key.
 * - A10 is once per affected appointment and absence, and once per absence and
 *   owner contact for the summary.
 * - A22 is once per staff member and shop-local day.
 */

const RULE_CODE = /^[a-z][a-z0-9_]*$/;

/** The rule code at the start of a dedupe key, or null. */
export function ruleCodeFromDedupeKey(dedupeKey: string): string | null {
  const [prefix] = dedupeKey.split(":");
  const code = prefix?.trim() ?? "";

  return RULE_CODE.test(code) ? code : null;
}

/** Whole seconds since the epoch for an ISO instant, or null when invalid. */
export function epochSeconds(instant: string | Date): number | null {
  const ms = typeof instant === "string" ? Date.parse(instant) : instant.getTime();

  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** What an A4 notice is about. */
export type BookingChangeKind = "rescheduled" | "cancelled";

/**
 * The change identity inside an A4 key.
 *
 * A reschedule is identified by its new start: moving to the same time twice
 * is the same notice. A cancel is once per appointment. `now` only fills in
 * when the start instant is malformed (a stored row always has a valid one).
 */
export function bookingChangeKeyPart(kind: BookingChangeKind, startsAt: string, now: Date): string {
  if (kind === "cancelled") {
    return "cancelled";
  }

  return `rescheduled:${epochSeconds(startsAt) ?? Math.floor(now.getTime() / 1000)}`;
}

export const messageKeys = {
  bookingConfirmation: (appointmentId: string): string =>
    `a1_booking_confirmation:${appointmentId}`,
  dayBeforeReminder: (appointmentId: string, startsAtEpoch: number): string =>
    `a2_day_before_reminder:${appointmentId}:${startsAtEpoch}`,
  finalReminder: (appointmentId: string, startsAtEpoch: number): string =>
    `a3_final_reminder:${appointmentId}:${startsAtEpoch}`,
  bookingChange: (appointmentId: string, change: string): string =>
    `a4_booking_change:${appointmentId}:${change}`,
  barberChange: (appointmentId: string, change: string): string =>
    `a4_barber_change:${appointmentId}:${change}`,
  waitlistOffer: (slotKey: string, waitlistId: string): string =>
    `a6_waitlist_offer:${slotKey}:${waitlistId}`,
  lateAlert: (appointmentId: string): string => `a7_late_alert:${appointmentId}`,
  lateDeskAlert: (appointmentId: string, contactId: string): string =>
    `a7_late_desk_alert:${appointmentId}:${contactId}`,
  queueNext: (entryId: string, aheadEntryId: string): string =>
    `a9_queue_next:${entryId}:${aheadEntryId}`,
  barberAbsence: (appointmentId: string, absenceKey: string): string =>
    `a10_barber_absence:${appointmentId}:${absenceKey}`,
  barberAbsenceOwner: (absenceKey: string, contactId: string): string =>
    `a10_barber_absence_owner:${absenceKey}:${contactId}`,
  staffSchedule: (staffId: string, date: string): string =>
    `a22_staff_schedule:${staffId}:${date}`,
} as const;
