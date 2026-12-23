/**
 * Timing and formatting rules for the operations automations A14, A24, A25 and
 * A26 (Phase 7 T4).
 *
 * Pure and deterministic like the other automation rule modules: no clock read,
 * no network and no database. `now`, working hours and settings values are all
 * inputs, so closing time, Monday morning and the failure buckets are unit
 * testable with a fake clock (docs/SPEC.md §4).
 *
 * A23 calendar sync has no message timing; its rules live with the calendar
 * integration instead.
 */

import { addDays, localDateKey, weekdayOf } from "@/lib/datetime";
import { localTimeToInstant, parseTimeToSeconds } from "@/lib/domain/slots";

// ---------------------------------------------------------------------------
// Clock helpers
// ---------------------------------------------------------------------------

/** "HH:MM" (24 h) from a stored setting, or null when it is not a real time. */
export function parseClockTime(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());

  if (match === null) {
    return null;
  }

  const hours = Number(match[1]);

  if (!Number.isFinite(hours) || hours > 23) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

// ---------------------------------------------------------------------------
// A14: closing time and the daily cash-up window
// ---------------------------------------------------------------------------

/**
 * How long after closing the cash-up still fires. It covers a late close and
 * scheduler downtime, and stays below a day so two shop days never overlap.
 */
export const CASH_UP_CATCH_UP_HOURS = 6;

/** One `working_hours` row, structural so the pure rule needs no data layer. */
export interface ClosingHoursRow {
  staffId: string | null;
  weekday: number;
  opensAt: string;
  closesAt: string;
}

/** One `holidays` row. */
export interface ClosingHolidayRow {
  date: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

/**
 * The shop's closing wall time for a local date, or null when it is closed.
 *
 * A holiday row wins: closed, or its own closing time. Otherwise the shop-wide
 * working-hours rows for the weekday decide; without any, the latest staff row
 * does (a staff-only configuration still has a closing). The latest valid
 * `closes_at` wins, and malformed times are ignored rather than guessed.
 */
export function shopClosingTime(input: {
  dateKey: string;
  weekday: number;
  workingHours: readonly ClosingHoursRow[];
  holidays: readonly ClosingHolidayRow[];
}): string | null {
  const holiday = input.holidays.find((row) => row.date === input.dateKey);

  if (holiday !== undefined) {
    if (holiday.isClosed) {
      return null;
    }

    if (holiday.closesAt !== null) {
      return holiday.closesAt;
    }
  }

  const today = input.workingHours.filter((row) => row.weekday === input.weekday);
  const shopWide = today.filter((row) => row.staffId === null);
  const source = shopWide.length > 0 ? shopWide : today;

  let latest: string | null = null;
  let latestSeconds = -1;

  for (const row of source) {
    const seconds = parseTimeToSeconds(row.closesAt);

    if (seconds !== null && seconds > latestSeconds) {
      latest = row.closesAt;
      latestSeconds = seconds;
    }
  }

  return latest;
}

/** The instant the cash-up for a local day is due, or null when invalid. */
export function cashUpTrigger(input: {
  dateKey: string;
  closingTime: string | null;
  /** Owner setting `cash_up_time`; empty/invalid means "at closing". */
  overrideTime?: string | null;
  timeZone: string;
}): Date | null {
  const time = parseClockTime(input.overrideTime) ?? parseClockTime(input.closingTime);

  if (time === null) {
    return null;
  }

  return localTimeToInstant(input.dateKey, time, input.timeZone);
}

/**
 * The local days whose cash-up is due now, oldest first.
 *
 * Yesterday is checked as well as today: a closing at 21:00 with the catch-up
 * window crosses midnight, so a 00:30 pass still reports the previous day. The
 * outbox dedupe key (one per day and owner contact) makes a repeated pass a
 * duplicate, never a second report.
 */
export function cashUpDueDays(input: {
  now: Date;
  timeZone: string;
  closingTimeFor: (dateKey: string) => string | null;
  overrideTime?: string | null;
  catchUpHours?: number;
}): string[] {
  const today = localDateKey(input.now, input.timeZone);

  if (today.length === 0) {
    return [];
  }

  const catchUpMs = (input.catchUpHours ?? CASH_UP_CATCH_UP_HOURS) * 3_600_000;
  const due: string[] = [];

  for (const day of [addDays(today, -1), today]) {
    const trigger = cashUpTrigger({
      dateKey: day,
      closingTime: input.closingTimeFor(day),
      overrideTime: input.overrideTime,
      timeZone: input.timeZone,
    });

    if (
      trigger !== null &&
      input.now.getTime() >= trigger.getTime() &&
      input.now.getTime() < trigger.getTime() + catchUpMs
    ) {
      due.push(day);
    }
  }

  return due;
}

// ---------------------------------------------------------------------------
// A25: ISO week and Monday morning
// ---------------------------------------------------------------------------

/** How long after Monday's report time the weekly report still fires. */
export const WEEKLY_REPORT_CATCH_UP_HOURS = 48;

export const DEFAULT_WEEKLY_REPORT_TIME = "09:00";

/** The Monday of the ISO week a local date belongs to, or null. */
export function mondayOf(dateKey: string): string | null {
  const weekday = weekdayOf(dateKey);

  if (weekday === null) {
    return null;
  }

  // 0 = Sunday ... 6 = Saturday; Monday is 1 and is 0 days back.
  return addDays(dateKey, -((weekday + 6) % 7));
}

/**
 * ISO 8601 week key (`2026-W51`) for a local date. The week belongs to the year
 * of its Thursday, which is what makes late-December weeks correct.
 */
export function isoWeekKey(dateKey: string): string | null {
  const date = new Date(`${dateKey}T00:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  date.setUTCDate(date.getUTCDate() - day + 3); // the week's Thursday

  const year = date.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);

  const week =
    1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 86_400_000));

  return `${year}-W${String(week).padStart(2, "0")}`;
}

export interface WeeklyReportWindow {
  /** The Monday the report runs on. */
  reportMonday: string;
  /** First day of the reported week (previous Monday), inclusive. */
  fromDay: string;
  /** Last day of the reported week (previous Sunday), inclusive. */
  toDay: string;
  /** ISO week key of the reported week: the dedupe identity. */
  weekKey: string;
  triggerAt: Date;
}

/**
 * The weekly report that is due now, or null.
 *
 * It fires from the most recent Monday at the owner-configured time
 * (default 09:00 shop time) for the previous ISO week, with a bounded catch-up
 * so a scheduler outage on Monday does not lose the report. The dedupe key is
 * the reported ISO week, so every pass - Monday or catch-up - is one message.
 */
export function weeklyReportWindow(input: {
  now: Date;
  timeZone: string;
  time?: string | null;
  catchUpHours?: number;
}): WeeklyReportWindow | null {
  const today = localDateKey(input.now, input.timeZone);
  const reportMonday = today.length === 0 ? null : mondayOf(today);

  if (reportMonday === null) {
    return null;
  }

  const time = parseClockTime(input.time) ?? DEFAULT_WEEKLY_REPORT_TIME;
  const triggerAt = localTimeToInstant(reportMonday, time, input.timeZone);

  if (triggerAt === null) {
    return null;
  }

  const catchUpMs = (input.catchUpHours ?? WEEKLY_REPORT_CATCH_UP_HOURS) * 3_600_000;

  if (input.now.getTime() < triggerAt.getTime() || input.now.getTime() >= triggerAt.getTime() + catchUpMs) {
    return null;
  }

  const fromDay = addDays(reportMonday, -7);
  const weekKey = isoWeekKey(fromDay);

  if (weekKey === null) {
    return null;
  }

  return {
    reportMonday,
    fromDay,
    toDay: addDays(reportMonday, -1),
    weekKey,
    triggerAt,
  };
}

// ---------------------------------------------------------------------------
// A26: failure signature and time bucket
// ---------------------------------------------------------------------------

/**
 * A short, stable failure code from an error text: the first segment, lower
 * case, only `[a-z0-9_]`, at most 40 characters.
 *
 * It is used inside a dedupe key and a message label, so it must never carry a
 * mobile number, email or token from the original error: anything that is not
 * a plain word character becomes an underscore.
 */
export function normaliseFailureCode(text: string | null | undefined, fallback = "unknown"): string {
  const raw = (text ?? "").trim().toLowerCase();

  if (raw.length === 0) {
    return fallback;
  }

  const first = raw.split(/[:\n]/, 1)[0] ?? "";
  // Never let a message recipient (an email or a phone number) survive into a
  // dedupe key or an alert label: it is replaced before the word-only filter.
  const redacted = first
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/g, "email")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "number");
  const cleaned = redacted
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

  return cleaned.length > 0 ? cleaned : fallback;
}

/** Whole-hour bucket of an instant, as a string, or null when unreadable. */
export function failureBucket(instant: string | Date | null | undefined): string | null {
  if (instant === null || instant === undefined) {
    return null;
  }

  const ms = typeof instant === "string" ? Date.parse(instant) : instant.getTime();

  return Number.isFinite(ms) ? String(Math.floor(ms / 3_600_000)) : null;
}
