/**
 * Retention and marketing timing (Phase 7 T3, docs/SPEC.md §7 A15-A19).
 *
 * Pure and deterministic: `now`, the shop zone and the configured values are
 * inputs, so every window boundary is unit-testable with a fake clock. The
 * scans (lib/server/retention.ts) pass these windows to the SQL candidate
 * functions; nothing here reads a clock or a database.
 *
 * The five automations are:
 * - A15 thank-you and review: 2 h after completion, one message per visit.
 * - A16 complaint alert: an owner/desk message when a private rating is low.
 * - A17 rebooking nudge: 21 days after the last visit, nothing booked.
 * - A18 win-back: 60 days inactive, an offer with an expiry date.
 * - A19 festival greeting: on the owner-configured festival date, opted-in
 *   customers only. (Birthday messages are not implemented: `customers` has
 *   no birthday column; see the Phase 7 T3 report.)
 *
 * A15, A17, A18 and A19 are marketing messages: they are queued with
 * `message_kind = 'marketing'`, so the worker applies the separate marketing
 * opt-in, quiet hours (9 PM - 9 AM) and the 2-per-month cap, and a WhatsApp
 * STOP blocks them. A16 is an owner/desk operational alert (utility).
 */

import { localDateKey } from "@/lib/datetime";

/** A15 fires this long after the visit completed (SPEC §7: 2 h). */
export const THANK_YOU_DELAY_MINUTES = 120;

/**
 * How long after the 2 h point a missed A15 is still worth sending. The scan
 * runs every minute; this bounded catch-up only covers scheduler downtime, so
 * a week-old visit is never asked for feedback as if it were fresh.
 */
export const THANK_YOU_CATCH_UP_HOURS = 24;

/** A17 fires after this many days without a visit (SPEC §7). */
export const REBOOKING_NUDGE_AFTER_DAYS = 21;

/** A18 fires after this many days inactive (SPEC §7); A17 stops here. */
export const WIN_BACK_AFTER_DAYS = 60;

/**
 * Upper bound for the win-back scan: a customer whose last visit is older
 * than this is not messaged again by the scan. The per-visit dedupe key
 * already makes it once ever, so this only keeps the candidate query bounded.
 */
export const WIN_BACK_LOOKBACK_DAYS = 3650;

/** Maximum candidates per retention rule in one scan pass. */
export const RETENTION_BATCH_SIZE = 50;

/** Ratings at or below this are "low" and alert the owner (A16). */
export const LOW_FEEDBACK_RATING = 3;

/** The ratings the public feedback form accepts. */
export const FEEDBACK_RATINGS = [1, 2, 3, 4, 5] as const;

/** Longest accepted private comment; the form and the API validate it. */
export const MAX_FEEDBACK_COMMENT_LENGTH = 500;

/** How long the win-back invitation stays open without a coupon expiry. */
export const WIN_BACK_OFFER_DAYS_DEFAULT = 14;

/** True when a private rating should alert the owner (A16: 1-3 of 5). */
export function isLowRating(rating: number): boolean {
  return Number.isInteger(rating) && rating >= 1 && rating <= LOW_FEEDBACK_RATING;
}

export interface ThankYouWindow {
  /** Earliest completion the scan still asks about (inclusive). */
  fromIso: string;
  /** Latest completion that is 2 h old (inclusive). */
  toIso: string;
}

/**
 * The completion window A15 is due for: `[now - delay - catch-up, now - delay]`.
 *
 * At exactly 2 h after completion the visit is due; one minute earlier it is
 * not. The delay is the owner-editable rule timing (absolute minutes), the
 * catch-up is a constant of the scan.
 */
export function thankYouWindow(
  now: Date,
  delayMinutes: number = THANK_YOU_DELAY_MINUTES,
  catchUpHours: number = THANK_YOU_CATCH_UP_HOURS,
): ThankYouWindow {
  const delayMs = Math.max(0, delayMinutes) * 60_000;
  const catchUpMs = Math.max(0, catchUpHours) * 3_600_000;
  const toMs = now.getTime() - delayMs;

  return {
    fromIso: new Date(toMs - catchUpMs).toISOString(),
    toIso: new Date(toMs).toISOString(),
  };
}

/**
 * True when the shop-local date of `now` is the configured festival date.
 * An empty or malformed date never matches, so an unset setting sends nothing.
 */
export function isFestivalToday(dateKey: string, now: Date, timeZone: string): boolean {
  const configured = dateKey.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(configured)) {
    return false;
  }

  return localDateKey(now, timeZone) === configured;
}

/**
 * The date the win-back invitation runs out: the coupon's own expiry when it
 * has one (never extend a coupon past its validity), otherwise `days` from now.
 * Returns a YYYY-MM-DD shop-local date key.
 */
export function winBackExpiryDate(
  input: { couponValidUntil: string | null; now: Date; days: number; timeZone: string },
): string {
  if (input.couponValidUntil !== null) {
    const key = localDateKey(input.couponValidUntil, input.timeZone);

    if (key.length > 0) {
      return key;
    }
  }

  const days = Math.max(1, Math.floor(input.days));
  const expiry = new Date(input.now.getTime() + days * 86_400_000);

  return localDateKey(expiry, input.timeZone);
}

/** True when an instant parses; malformed dates are never compared silently. */
export function isValidInstant(instant: string): boolean {
  return Number.isFinite(Date.parse(instant));
}

/**
 * A clickable owner-configured URL, or null. Only http(s) is accepted so a
 * malformed setting is left out of a message instead of printed as a broken or
 * unsafe link.
 */
export function parseMessageUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const candidate = value.trim();

  if (candidate.length === 0) {
    return null;
  }

  try {
    const url = new URL(candidate);

    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export interface FestivalGreetingConfig {
  /** Shop-local YYYY-MM-DD; empty means A19 sends nothing. */
  date: string;
  /** Greeting name, e.g. "Pongal"; empty means A19 sends nothing. */
  name: string;
  /** Optional coupon code; empty means a greeting without a coupon. */
  couponCode: string;
}

/**
 * The owner-configured festival greeting. Every field is validated: a missing
 * or malformed value becomes empty, and an empty date/name sends nothing - the
 * shop never invents a festival.
 */
export function parseFestivalGreeting(value: unknown): FestivalGreetingConfig {
  const record =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const date = typeof record.date === "string" ? record.date.trim() : "";
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const couponCode = typeof record.coupon_code === "string" ? record.coupon_code.trim() : "";

  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    name: name.slice(0, 80),
    couponCode: couponCode.slice(0, 40),
  };
}

/** A positive day count from a settings value, or the fallback. */
export function parsePositiveDays(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.min(Math.floor(value), 365)
    : fallback;
}

/** A trimmed settings string, capped; empty when the value is not a string. */
export function parseSettingText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}
