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
 *
 * ## Retention and marketing keys (Phase 7 T3)
 *
 * - A15 is once per completed appointment.
 * - A16 is once per feedback and owner/desk contact.
 * - A17/A18 are once per customer and last completed visit: a new visit starts
 *   a new cycle, and a customer who never returns is not nudged again.
 * - A19 is once per festival date and customer.
 *
 * ## Operations keys (Phase 7 T4)
 *
 * - A14 is once per shop day and owner contact; A25 once per ISO week and
 *   owner contact.
 * - A24 carries the open reorder-alert id: one alert per low-stock episode, a
 *   new id after a restock, so the next drop alerts again.
 * - A26 carries the failure signature and its hour bucket (and the configured
 *   recipient slot), so a broken job alerts at most once per signature and hour.
 *
 * The prefixes are exported too: the SQL candidate functions anti-join on
 * `prefix:...` so already-queued messages drop out and the scan makes progress.
 */

const RULE_CODE = /^[a-z][a-z0-9_]*$/;

/** The stable first segment of each retention dedupe key (see messageKeys). */
export const messageKeyPrefixes = {
  thankYouReview: "a15_thank_you_review",
  complaintAlert: "a16_complaint_alert",
  rebookingNudge: "a17_rebooking_nudge",
  winBack: "a18_win_back",
  festivalGreeting: "a19_festival_greeting",
} as const;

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
  thankYouReview: (appointmentId: string): string =>
    `${messageKeyPrefixes.thankYouReview}:${appointmentId}`,
  complaintAlert: (feedbackId: string, contactId: string): string =>
    `${messageKeyPrefixes.complaintAlert}:${feedbackId}:${contactId}`,
  rebookingNudge: (customerId: string, lastAppointmentId: string): string =>
    `${messageKeyPrefixes.rebookingNudge}:${customerId}:${lastAppointmentId}`,
  winBack: (customerId: string, lastAppointmentId: string): string =>
    `${messageKeyPrefixes.winBack}:${customerId}:${lastAppointmentId}`,
  festivalGreeting: (festivalDate: string, customerId: string): string =>
    `${messageKeyPrefixes.festivalGreeting}:${festivalDate}:${customerId}`,
  loyalty: (customerId: string, appointmentId: string): string =>
    `a20_loyalty:${customerId}:${appointmentId}`,
  referral: (referralId: string, customerId: string): string =>
    `a21_referral:${referralId}:${customerId}`,
  staffSchedule: (staffId: string, date: string): string =>
    `a22_staff_schedule:${staffId}:${date}`,
  // -- Operations (Phase 7 T4) ----------------------------------------------
  /** A14: once per shop day and owner contact. */
  dailyCashUp: (dateKey: string, contactId: string): string =>
    `a14_daily_cash_up:${dateKey}:${contactId}`,
  /**
   * A24: once per low-stock episode and owner contact. The alert id is the
   * open reorder-alert row, so a product that stays low is one message and a
   * restock followed by a new drop is a new episode with a new key.
   */
  lowStock: (productId: string, alertId: string, contactId: string): string =>
    `a24_low_stock:${productId}:${alertId}:${contactId}`,
  /** A25: once per ISO week and owner contact. */
  weeklyReport: (weekKey: string, contactId: string): string =>
    `a25_weekly_report:${weekKey}:${contactId}`,
  /** A26: once per failure signature, hour bucket and recipient. */
  systemWatch: (
    kind: string,
    signature: string,
    bucket: string,
    contactId: string,
  ): string => `a26_system_watch:${kind}:${signature}:${bucket}:${contactId}`,
} as const;
