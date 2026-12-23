/**
 * Automation rule codes (Phase 5 T3).
 *
 * One place for the stable rule codes the scheduler, the worker, the enqueue
 * services and the SQL seeds all refer to. The code is also the first segment
 * of every outbox dedupe key (lib/automation/keys.ts), so the worker can find
 * the rule's on/off switch from a queued row alone.
 */

export const AUTOMATION_RULE = {
  /** A1: booking confirmation (booking confirmed or paid). */
  bookingConfirmation: "a1_booking_confirmation",
  /** A2: day-before reminder, 24 h before the start. */
  dayBeforeReminder: "a2_day_before_reminder",
  /** A3: final reminder, 2 h before the start. */
  finalReminder: "a3_final_reminder",
  /** A4: change notice to the customer (reschedule or cancel). */
  bookingChange: "a4_booking_change",
  /** A4: change notice to the barber/desk (reschedule or cancel). */
  barberChange: "a4_barber_change",
  /** A6: freed slot offered to the next waitlist entry. */
  waitlistOffer: "a6_waitlist_offer",
  /** A7: polite late note to the customer, 10 min after the start. */
  lateAlert: "a7_late_alert",
  /** A7: late-arrival alert to the desk/owner. */
  lateDeskAlert: "a7_late_desk_alert",
  /** A9: "you are next" to the walk-in with exactly one person ahead. */
  queueNext: "a9_queue_next",
  /** A10: barber absence offer to each affected customer. */
  barberAbsence: "a10_barber_absence",
  /** A10: absence summary to the owner/desk. */
  barberAbsenceOwner: "a10_barber_absence_owner",
  /** A15: thank-you and private-feedback request, 2 h after completion. */
  thankYouReview: "a15_thank_you_review",
  /** A16: owner/desk alert on a low private rating. */
  complaintAlert: "a16_complaint_alert",
  /** A17: rebooking nudge, 21 days after the last visit with nothing booked. */
  rebookingNudge: "a17_rebooking_nudge",
  /** A18: win-back offer, 60 days inactive. */
  winBack: "a18_win_back",
  /** A19: festival greeting and coupon, opted-in customers only. */
  festivalGreeting: "a19_festival_greeting",
  /** A20: a completed visit earned a stamp; queued on every 10th-visit reward. */
  loyalty: "a20_loyalty",
  /** A21: a referred friend's first paid visit credited both customers. */
  referral: "a21_referral",
  /** A22: each barber's appointments for the day, 30 min before opening. */
  staffSchedule: "a22_staff_schedule",
  /** A14: daily cash-up to the owner at closing time. */
  dailyCashUp: "a14_daily_cash_up",
  /** A23: one-way appointment sync to each barber's Google Calendar. */
  calendarSync: "a23_calendar_sync",
  /** A24: owner alert (and reorder list) when stock drops below its level. */
  lowStock: "a24_low_stock",
  /** A25: Monday-morning weekly report to the owner. */
  weeklyReport: "a25_weekly_report",
  /** A26: developer alert on failed jobs, webhooks and backups. */
  systemWatch: "a26_system_watch",
} as const;

export type AutomationRuleCode = (typeof AUTOMATION_RULE)[keyof typeof AUTOMATION_RULE];

export interface ReminderRuleDefinition {
  ruleCode: AutomationRuleCode;
  /** Minutes before the start used when the rule row has no timing. */
  defaultOffsetMinutes: number;
}

/**
 * The time-based reminders the due scan schedules. The offset is positive
 * ("minutes before"); the stored `automation_rules.timing_offset_minutes` is
 * negative for these rows (-1440, -120) and its absolute value wins when set,
 * because the owner may edit the timing from the dashboard (docs/SPEC.md §10).
 */
export const REMINDER_RULES: readonly ReminderRuleDefinition[] = [
  { ruleCode: AUTOMATION_RULE.dayBeforeReminder, defaultOffsetMinutes: 24 * 60 },
  { ruleCode: AUTOMATION_RULE.finalReminder, defaultOffsetMinutes: 2 * 60 },
];

/** Appointments in these states may still receive reminders. */
export const REMINDER_APPOINTMENT_STATUSES = ["confirmed", "checked_in"] as const;

/** Minutes past the start after which a late alert fires (SPEC §6 grace, §7 A7). */
export const LATE_ALERT_GRACE_MINUTES = 10;

/** How far back the late-alert scan looks, so downtime does not lose the alert. */
export const LATE_ALERT_LOOKBACK_MINUTES = 60;

/** Minutes before opening the staff schedule goes out (SPEC §7 A22). */
export const STAFF_SCHEDULE_LEAD_MINUTES = 30;

/**
 * Bounded catch-up after opening for A22: the scan window is
 * `[opening - lead, opening + catchUp)`, so scheduler downtime around the
 * trigger does not lose the day's staff schedule. The per-staff/per-day
 * dedupe key still guarantees exactly one schedule per barber per day.
 */
export const STAFF_SCHEDULE_CATCH_UP_MINUTES = 120;
