/**
 * Insights metrics (Phase 6 T7, docs/SPEC.md §10, docs/UX-JOURNEYS.md §6.6).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md §4): no
 * clock reads, no network and no database. The shop-day range, the stored rows
 * and the time zone are all inputs, so every metric is unit testable.
 *
 * ## Rules this module keeps
 *
 * - Money is integer paise: amounts are summed as integers, never through
 *   rupees or floating point. A malformed amount counts as 0.
 * - Rates never produce NaN or Infinity. A zero denominator returns
 *   `percent: null`, and the UI shows an empty state instead of a fake 0 %.
 * - Utilisation is capped at 100 % for display, but the uncapped value is
 *   kept (`rawPercent`, `capped`) so the screen can explain the cap.
 * - Every metric is defined in one place here and repeated in the UI text:
 *   the browser never recalculates anything.
 * - Calendar days are shop-local days (Asia/Kolkata by default at the call
 *   sites); instants stay UTC ISO strings and are mapped with Intl.
 */

import { addDays, hourInZone, localDateKey, weekdayOf } from "@/lib/datetime";

import { isPaidStatus } from "./payments";
import { isDayKey } from "./reconcile";

/** The shop's display zone when a caller does not pass one (docs/AGENTS.md). */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

/**
 * Safety cap for a day range. The admin range parser allows 366 days; this
 * only keeps a malformed direct call from looping forever.
 */
export const MAX_RANGE_DAYS = 1000;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Every shop-local day key in [fromDay, toDay], ascending. Invalid keys or a
 * reversed range return []. At most MAX_RANGE_DAYS keys are produced.
 */
export function dayKeysBetween(fromDay: string, toDay: string): string[] {
  if (!isDayKey(fromDay) || !isDayKey(toDay) || fromDay > toDay) {
    return [];
  }

  const days: string[] = [];
  let cursor = fromDay;

  for (let index = 0; index < MAX_RANGE_DAYS; index += 1) {
    days.push(cursor);

    if (cursor === toDay) {
      break;
    }

    cursor = addDays(cursor, 1);
  }

  return days;
}

/** Coerces an unknown amount to whole, non-negative paise. */
function toPaise(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** The shop-local day of an instant, or null when it is missing or invalid. */
function dayOf(instant: string | null, timeZone: string): string | null {
  if (instant === null) {
    return null;
  }

  const key = localDateKey(instant, timeZone);

  return key === "" ? null : key;
}

export interface Share {
  /** Rounded percentage capped at 100 for display; null when there is no denominator. */
  percent: number | null;
  /** The same percentage before the cap (may exceed 100 for utilisation). */
  rawPercent: number | null;
  /** True when the raw value exceeds 100 % and the display was capped. */
  capped: boolean;
}

/**
 * numerator / denominator as a percentage, rounded to one decimal.
 * A zero (or invalid) denominator is `percent: null` - never NaN.
 */
export function shareOf(numerator: number, denominator: number): Share {
  const top = Number.isFinite(numerator) ? Math.max(0, numerator) : 0;

  if (!Number.isFinite(denominator) || denominator <= 0) {
    return { percent: null, rawPercent: null, capped: false };
  }

  const raw = (top / denominator) * 100;
  const rounded = Math.round(raw * 10) / 10;

  return {
    percent: Math.min(100, rounded),
    rawPercent: rounded,
    capped: raw > 100,
  };
}

// ---------------------------------------------------------------------------
// Revenue
// ---------------------------------------------------------------------------

/** One payment row the revenue metric reads. */
export interface InsightsPayment {
  amountPaise: number;
  status: string;
  capturedAt: string | null;
  createdAt: string;
}

/** One refund row the revenue metric reads. */
export interface InsightsRefund {
  amountPaise: number;
  status: string;
  processedAt: string | null;
  createdAt: string;
}

/** A25 counts actual bookings in the selected window, including cancellations. */
export function countBookings(appointments: readonly { status: string }[]): number {
  return appointments.filter((row) => row.status !== "held" && row.status !== "expired").length;
}

export interface RevenueDay {
  /** Shop-local day key, YYYY-MM-DD. */
  day: string;
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
}

export interface RevenueSummary {
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
  /** One row per day of the range, in order, zero days included. */
  days: RevenueDay[];
  paymentCount: number;
  refundCount: number;
  /** Whether any money moved: the UI shows an empty state when false. */
  hasMoney: boolean;
}

export interface RevenueInput {
  fromDay: string;
  toDay: string;
  timeZone?: string;
  payments: readonly InsightsPayment[];
  refunds: readonly InsightsRefund[];
}

/**
 * Revenue = captured payments minus processed refunds, attributed to the
 * shop-local day of `captured_at` / `processed_at` (falling back to
 * `created_at` for an old row without the stamp). Pending and failed refunds
 * are never subtracted; unpaid payment statuses are never added.
 */
export function summariseRevenue(input: RevenueInput): RevenueSummary {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const days = dayKeysBetween(input.fromDay, input.toDay);
  const byDay = new Map<string, RevenueDay>(
    days.map((day) => [day, { day, capturedPaise: 0, refundedPaise: 0, netPaise: 0 }]),
  );
  const summary: RevenueSummary = {
    capturedPaise: 0,
    refundedPaise: 0,
    netPaise: 0,
    days: [],
    paymentCount: 0,
    refundCount: 0,
    hasMoney: false,
  };

  for (const payment of input.payments) {
    if (!isPaidStatus(payment.status)) {
      continue;
    }

    const day = dayOf(payment.capturedAt ?? payment.createdAt, timeZone);
    const row = day === null ? undefined : byDay.get(day);

    if (row === undefined) {
      continue;
    }

    const amount = toPaise(payment.amountPaise);

    row.capturedPaise += amount;
    summary.capturedPaise += amount;
    summary.paymentCount += 1;
  }

  for (const refund of input.refunds) {
    if (refund.status !== "processed") {
      continue;
    }

    const day = dayOf(refund.processedAt ?? refund.createdAt, timeZone);
    const row = day === null ? undefined : byDay.get(day);

    if (row === undefined) {
      continue;
    }

    const amount = toPaise(refund.amountPaise);

    row.refundedPaise += amount;
    summary.refundedPaise += amount;
    summary.refundCount += 1;
  }

  summary.days = days.map((day) => {
    const row = byDay.get(day) ?? { day, capturedPaise: 0, refundedPaise: 0, netPaise: 0 };

    return { ...row, netPaise: row.capturedPaise - row.refundedPaise };
  });
  summary.netPaise = summary.capturedPaise - summary.refundedPaise;
  summary.hasMoney = summary.paymentCount > 0 || summary.refundCount > 0;

  return summary;
}

// ---------------------------------------------------------------------------
// Chair utilisation
// ---------------------------------------------------------------------------

/**
 * Appointment statuses that represent booked chair time. Holds are not a
 * booking yet; cancelled, no-show and expired rows released the chair.
 */
export const UTILISATION_STATUSES = ["confirmed", "checked_in", "in_service", "completed"] as const;

export interface UtilisationStaff {
  id: string;
  displayName: string;
}

/** One active `working_hours` row; a null staffId is the shop-wide row. */
export interface UtilisationWorkingHours {
  staffId: string | null;
  /** 0 = Sunday ... 6 = Saturday, like Postgres `extract(dow)`. */
  weekday: number;
  /** Local wall time, HH:MM or HH:MM:SS. */
  opensAt: string;
  closesAt: string;
}

/** One `holidays` row inside the range. */
export interface UtilisationHoliday {
  date: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface UtilisationAppointment {
  staffId: string;
  startsAt: string;
  durationMinutes: number;
  status: string;
}

export interface ChairUtilisationTotals {
  bookedMinutes: number;
  availableMinutes: number;
  /** Capped at 100; null when no working minutes are recorded. */
  percent: number | null;
  rawPercent: number | null;
  capped: boolean;
}

export interface ChairUtilisationRow extends ChairUtilisationTotals {
  staffId: string;
  displayName: string;
}

export interface ChairUtilisationSummary {
  overall: ChairUtilisationTotals;
  rows: ChairUtilisationRow[];
}

export interface ChairUtilisationInput {
  fromDay: string;
  toDay: string;
  timeZone?: string;
  /** Active, bookable staff - the chairs that can take appointments. */
  staff: readonly UtilisationStaff[];
  workingHours: readonly UtilisationWorkingHours[];
  holidays?: readonly UtilisationHoliday[];
  appointments: readonly UtilisationAppointment[];
}

interface MinuteInterval {
  start: number;
  end: number;
}

/** "HH:MM" or "HH:MM:SS" as minutes after midnight, or null when invalid. */
export function parseClockMinutes(value: string): number | null {
  const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());

  if (match === null) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (!Number.isFinite(hours) || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
}

/** Sorts and merges overlapping or touching intervals so minutes are counted once. */
export function mergeIntervals(intervals: readonly MinuteInterval[]): MinuteInterval[] {
  const sorted = [...intervals]
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: MinuteInterval[] = [];

  for (const interval of sorted) {
    const last = merged[merged.length - 1];

    if (last !== undefined && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }

  return merged;
}

function minutesOf(intervals: readonly MinuteInterval[]): number {
  return intervals.reduce((sum, interval) => sum + (interval.end - interval.start), 0);
}

/**
 * A barber's own active hours win; without any, the shop-wide hours apply -
 * the same rule the booking availability uses (lib/server/availability.ts).
 */
function hoursFor(
  staffId: string,
  workingHours: readonly UtilisationWorkingHours[],
): UtilisationWorkingHours[] {
  const own = workingHours.filter((row) => row.staffId === staffId);

  return own.length > 0 ? own : workingHours.filter((row) => row.staffId === null);
}

/** Available minutes of one barber across every day of the range. */
function availableMinutesFor(
  staffId: string,
  days: readonly string[],
  workingHours: readonly UtilisationWorkingHours[],
  holidays: ReadonlyMap<string, UtilisationHoliday>,
): number {
  const rows = hoursFor(staffId, workingHours);
  let total = 0;

  for (const day of days) {
    const holiday = holidays.get(day);

    if (holiday?.isClosed === true) {
      continue;
    }

    const weekday = weekdayOf(day);

    if (weekday === null) {
      continue;
    }

    let shifts = mergeIntervals(
      rows
        .filter((row) => row.weekday === weekday)
        .flatMap((row) => {
          const start = parseClockMinutes(row.opensAt);
          const end = parseClockMinutes(row.closesAt);

          // A malformed row is ignored, never counted as a whole-day shift.
          return start === null || end === null ? [] : [{ start, end }];
        }),
    );

    if (holiday !== undefined) {
      const opens = holiday.opensAt === null ? null : parseClockMinutes(holiday.opensAt);
      const closes = holiday.closesAt === null ? null : parseClockMinutes(holiday.closesAt);

      if (opens === null || closes === null || closes <= opens) {
        // is_closed = false promises special hours; malformed hours fail
        // closed rather than overstating the available time.
        continue;
      }

      shifts = shifts
        .map((shift) => ({
          start: Math.max(shift.start, opens),
          end: Math.min(shift.end, closes),
        }))
        .filter((shift) => shift.end > shift.start);
    }

    total += minutesOf(shifts);
  }

  return total;
}

/**
 * Chair utilisation = booked service minutes / available working minutes.
 *
 * - Booked: `duration_minutes` of appointments starting in the range whose
 *   status is in UTILISATION_STATUSES, for staff in the roster.
 * - Available: shifts from working hours (own hours, else shop-wide) per day;
 *   overlapping shifts are merged; a closed holiday removes the day and
 *   special holiday hours clip the shifts.
 * - Time off is not subtracted (not part of T7); see the report.
 * - More booked than available can happen (walk-ins, extra hours); the display
 *   stays at 100 % and `capped` tells the UI to explain it.
 */
export function summariseChairUtilisation(input: ChairUtilisationInput): ChairUtilisationSummary {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const days = dayKeysBetween(input.fromDay, input.toDay);
  const daySet = new Set(days);
  const holidayMap = new Map((input.holidays ?? []).map((row) => [row.date, row] as const));
  const roster = new Map(input.staff.map((member) => [member.id, member] as const));
  const bookedByStaff = new Map<string, number>();

  for (const appointment of input.appointments) {
    if (
      !roster.has(appointment.staffId) ||
      !(UTILISATION_STATUSES as readonly string[]).includes(appointment.status) ||
      !daySet.has(dayOf(appointment.startsAt, timeZone) ?? "")
    ) {
      continue;
    }

    const minutes = Number.isFinite(appointment.durationMinutes)
      ? Math.max(0, Math.floor(appointment.durationMinutes))
      : 0;

    bookedByStaff.set(appointment.staffId, (bookedByStaff.get(appointment.staffId) ?? 0) + minutes);
  }

  const rows: ChairUtilisationRow[] = input.staff.map((member) => {
    const bookedMinutes = bookedByStaff.get(member.id) ?? 0;
    const availableMinutes = availableMinutesFor(member.id, days, input.workingHours, holidayMap);

    return {
      staffId: member.id,
      displayName: member.displayName,
      bookedMinutes,
      availableMinutes,
      ...shareOf(bookedMinutes, availableMinutes),
    };
  });

  const bookedMinutes = rows.reduce((sum, row) => sum + row.bookedMinutes, 0);
  const availableMinutes = rows.reduce((sum, row) => sum + row.availableMinutes, 0);

  return {
    overall: { bookedMinutes, availableMinutes, ...shareOf(bookedMinutes, availableMinutes) },
    rows,
  };
}

// ---------------------------------------------------------------------------
// Repeat rate
// ---------------------------------------------------------------------------

/** Statuses that count as a visit for the repeat rate. */
export const COMPLETED_STATUS = "completed";

export interface RepeatAppointment {
  customerId: string;
  status: string;
  startsAt: string;
}

export interface RepeatRateSummary {
  /** Customers with 2 or more completed visits in the range. */
  repeatCustomers: number;
  /** Customers with at least one completed visit in the range. */
  visitingCustomers: number;
  /** Repeat customers / visiting customers, in percent; null when no visits. */
  percent: number | null;
  completedVisits: number;
}

/**
 * Repeat rate = customers with 2+ completed visits / customers with 1+
 * completed visits, both inside the range. A customer is the appointment's
 * `customer_id`, counted once however many visits they had.
 */
export function summariseRepeatRate(input: {
  fromDay: string;
  toDay: string;
  timeZone?: string;
  appointments: readonly RepeatAppointment[];
}): RepeatRateSummary {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const daySet = new Set(dayKeysBetween(input.fromDay, input.toDay));
  const visitsByCustomer = new Map<string, number>();

  for (const appointment of input.appointments) {
    if (
      appointment.status !== COMPLETED_STATUS ||
      !daySet.has(dayOf(appointment.startsAt, timeZone) ?? "")
    ) {
      continue;
    }

    visitsByCustomer.set(
      appointment.customerId,
      (visitsByCustomer.get(appointment.customerId) ?? 0) + 1,
    );
  }

  let repeatCustomers = 0;
  let completedVisits = 0;

  for (const visits of visitsByCustomer.values()) {
    completedVisits += visits;

    if (visits >= 2) {
      repeatCustomers += 1;
    }
  }

  const visitingCustomers = visitsByCustomer.size;

  return {
    repeatCustomers,
    visitingCustomers,
    percent: shareOf(repeatCustomers, visitingCustomers).percent,
    completedVisits,
  };
}

// ---------------------------------------------------------------------------
// No-show rate
// ---------------------------------------------------------------------------

/** Default free-cancellation window (SPEC §6: until 2 hours before). */
export const LATE_CANCEL_WINDOW_MINUTES = 120;

export interface NoShowAppointment {
  status: string;
  startsAt: string;
  cancelledAt: string | null;
}

export interface NoShowRateSummary {
  noShows: number;
  completed: number;
  /** Cancelled inside the free-cancellation window (or after the start). */
  cancelledLate: number;
  /** Cancelled with no readable time: excluded, never guessed late. */
  cancelledUnknown: number;
  /** Cancelled before the free window: excluded. */
  cancelledEarly: number;
  /** The free-cancellation window this summary used, in minutes. */
  windowMinutes: number;
  /** no-shows / (completed + no-shows + late cancellations); null when 0. */
  percent: number | null;
}

/**
 * No-show rate = no-shows / (completed + no-shows + late cancellations).
 *
 * A cancellation is late when `cancelled_at` is strictly after
 * `starts_at - window` (a cancellation exactly at the window edge was free).
 * Cancellations without a readable time are excluded and counted separately.
 */
export function summariseNoShowRate(input: {
  fromDay: string;
  toDay: string;
  timeZone?: string;
  appointments: readonly NoShowAppointment[];
  lateCancelWindowMinutes?: number;
}): NoShowRateSummary {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const daySet = new Set(dayKeysBetween(input.fromDay, input.toDay));
  const windowMinutes = Math.max(0, input.lateCancelWindowMinutes ?? LATE_CANCEL_WINDOW_MINUTES);
  const windowMs = windowMinutes * 60_000;
  const summary: NoShowRateSummary = {
    noShows: 0,
    completed: 0,
    cancelledLate: 0,
    cancelledUnknown: 0,
    cancelledEarly: 0,
    windowMinutes,
    percent: null,
  };

  for (const appointment of input.appointments) {
    if (!daySet.has(dayOf(appointment.startsAt, timeZone) ?? "")) {
      continue;
    }

    if (appointment.status === COMPLETED_STATUS) {
      summary.completed += 1;
      continue;
    }

    if (appointment.status === "no_show") {
      summary.noShows += 1;
      continue;
    }

    if (appointment.status !== "cancelled") {
      continue;
    }

    const startsMs = Date.parse(appointment.startsAt);
    const cancelledMs =
      appointment.cancelledAt === null ? NaN : Date.parse(appointment.cancelledAt);

    if (!Number.isFinite(startsMs) || !Number.isFinite(cancelledMs)) {
      summary.cancelledUnknown += 1;
    } else if (cancelledMs > startsMs - windowMs) {
      summary.cancelledLate += 1;
    } else {
      summary.cancelledEarly += 1;
    }
  }

  summary.percent = shareOf(
    summary.noShows,
    summary.completed + summary.noShows + summary.cancelledLate,
  ).percent;

  return summary;
}

// ---------------------------------------------------------------------------
// Peak hours
// ---------------------------------------------------------------------------

/**
 * Statuses counted in peak hours: appointments that were expected or served.
 * Holds and expired holds were never a booking; cancellations released the
 * time, so they are not counted either.
 */
export const PEAK_STATUSES = [
  "confirmed",
  "checked_in",
  "in_service",
  "completed",
  "no_show",
] as const;

/** How many busiest slots the summary reports. */
export const BUSIEST_HOURS = 3;

export interface PeakAppointment {
  status: string;
  startsAt: string;
}

export interface PeakHourRow {
  /** Shop-local hour, 0-23. */
  hour: number;
  count: number;
}

export interface PeakHoursSummary {
  /** Hours with at least one appointment, ascending by hour. */
  rows: PeakHourRow[];
  /** The busiest hours, count descending then hour ascending. */
  busiest: PeakHourRow[];
  total: number;
  maxCount: number;
}

/** Appointments per shop-local hour of day, with the busiest slots. */
export function summarisePeakHours(input: {
  fromDay: string;
  toDay: string;
  timeZone?: string;
  appointments: readonly PeakAppointment[];
}): PeakHoursSummary {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const daySet = new Set(dayKeysBetween(input.fromDay, input.toDay));
  const counts = new Map<number, number>();
  let total = 0;

  for (const appointment of input.appointments) {
    if (
      !(PEAK_STATUSES as readonly string[]).includes(appointment.status) ||
      !daySet.has(dayOf(appointment.startsAt, timeZone) ?? "") ||
      !Number.isFinite(Date.parse(appointment.startsAt))
    ) {
      continue;
    }

    const hour = hourInZone(appointment.startsAt, timeZone);

    counts.set(hour, (counts.get(hour) ?? 0) + 1);
    total += 1;
  }

  const rows = [...counts.entries()]
    .map(([hour, count]) => ({ hour, count }))
    .sort((left, right) => left.hour - right.hour);
  const busiest = [...rows]
    .sort((left, right) => right.count - left.count || left.hour - right.hour)
    .slice(0, BUSIEST_HOURS);

  return {
    rows,
    busiest,
    total,
    maxCount: busiest[0]?.count ?? 0,
  };
}
