import type { MessageKey } from "@/lib/messages";

import { can } from "./permissions";
import type { StaffRole } from "./roles";

/**
 * Pure rules for the Manage admin area (docs/SPEC.md §10, docs/UX-JOURNEYS.md
 * §6.2).
 *
 * No database, network or framework imports: role decisions, rupee-to-paise
 * parsing, weekday ordering and time checks live here so every branch is unit
 * testable. The server actions and services resolve the facts (who is signed
 * in, what the form said) and apply these rules.
 *
 * Money: the owner types rupees; the server converts to integer paise before a
 * write. Nothing in the browser decides a stored price (docs/SPEC.md §2 rule 2).
 */

/** Owner only: the catalogue and the shop's operating rules (UX §6.0). */
export function canManageCatalogue(role: StaffRole): boolean {
  return can(role, "manage.view");
}

/** Upper bound for one rupee input (₹1 crore), well inside a Postgres integer of paise. */
export const MAX_PRICE_RUPEES = 10_000_000;

/** The database's own duration constraint (services_duration_range). */
export const MAX_DURATION_MINUTES = 600;

const RUPEES_PATTERN = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/**
 * "200", "1,200.50", "₹ 99" -> integer paise, or null when the text is not a
 * plain non-negative rupee amount with at most two decimals.
 *
 * The owner's form only ever sends this text; a hidden paise field would be a
 * client-supplied price and is never read.
 */
export function parseRupeesToPaise(value: string): number | null {
  const text = value
    .trim()
    .replace(/^₹\s*/, "")
    .replace(/,/g, "");
  const match = RUPEES_PATTERN.exec(text);

  if (match === null) {
    return null;
  }

  const rupees = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const paise = rupees * 100 + Number(fraction);

  return Number.isSafeInteger(paise) && paise <= MAX_PRICE_RUPEES * 100 ? paise : null;
}

/** Integer paise -> the rupees text an edit form starts with, e.g. 20050 -> "200.50". */
export function formatRupeesInput(paise: number): string {
  if (!Number.isFinite(paise)) {
    return "";
  }

  const sign = paise < 0 ? "-" : "";
  const absolute = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(absolute / 100);
  const fraction = absolute % 100;

  return fraction === 0
    ? `${sign}${rupees}`
    : `${sign}${rupees}.${String(fraction).padStart(2, "0")}`;
}

/** Weekday order for the hours screen: the working week starts on Monday. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** The shop's weekly off (docs/SHOP.md). Rows are the source of truth: a Tuesday row opens it. */
export const WEEKLY_OFF_WEEKDAY = 2;

export function isWeekday(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 6;
}

/** Catalogue key for a weekday name. */
export function weekdayLabelKey(weekday: number): MessageKey {
  switch (weekday) {
    case 0:
      return "admin.manage.weekday.sunday";
    case 1:
      return "admin.manage.weekday.monday";
    case 2:
      return "admin.manage.weekday.tuesday";
    case 3:
      return "admin.manage.weekday.wednesday";
    case 4:
      return "admin.manage.weekday.thursday";
    case 5:
      return "admin.manage.weekday.friday";
    case 6:
      return "admin.manage.weekday.saturday";
    default:
      return "admin.manage.weekday.unknown";
  }
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A `HH:MM` time of day, as a time input sends it. */
export function isTimeOfDay(value: string): boolean {
  return TIME_PATTERN.test(value);
}

/** Minutes since midnight for a `HH:MM` value, or null. */
export function timeToMinutes(value: string): number | null {
  if (!isTimeOfDay(value)) {
    return null;
  }

  const [hours = "", minutes = ""] = value.split(":");

  return Number(hours) * 60 + Number(minutes);
}

/** Whether a same-day range is valid: both times present and opening before closing. */
export function isValidTimeRange(opensAt: string, closesAt: string): boolean {
  const open = timeToMinutes(opensAt);
  const close = timeToMinutes(closesAt);

  return open !== null && close !== null && open < close;
}

/** A `YYYY-MM-DDTHH:MM` value from a datetime-local input. */
export function isLocalDateTime(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);

  return match !== null && isTimeOfDay(match[2] ?? "");
}

/** Splits a datetime-local value into its date and time halves, or null. */
export function splitLocalDateTime(value: string): { date: string; time: string } | null {
  if (!isLocalDateTime(value)) {
    return null;
  }

  const [date = "", time = ""] = value.split("T");

  return { date, time };
}

export const DISCOUNT_TYPES = ["percent", "fixed"] as const;

export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export function isDiscountType(value: unknown): value is DiscountType {
  return typeof value === "string" && (DISCOUNT_TYPES as readonly string[]).includes(value);
}

/** A `YYYY-MM-DD` calendar date, without checking that the day exists (the DB does). */
export function isDateKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** A `YYYY-MM-DD` date that really exists (rejects 2026-02-31). */
export function isCalendarDate(value: string): boolean {
  if (!isDateKey(value)) {
    return false;
  }

  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}
