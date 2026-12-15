/**
 * Primitive input checks shared by the API and the domain layer.
 *
 * Request bodies and query strings are parsed with Zod in lib/server/schemas.ts.
 * This module keeps the small, dependency-free helpers those schemas and the
 * services use: canonical Indian mobiles, real local dates, ISO instants and
 * uuid checks. Money, duration and price are deliberately absent from every
 * input type: the server recomputes them from database rows
 * (docs/SPEC.md §2 rule 2).
 */

/** Longest availability range accepted in one request, in days. */
export const MAX_AVAILABILITY_DAYS = 31;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// Same rule as lib/domain/slots.ts: an instant must carry an explicit offset,
// otherwise Date.parse would use the server's local zone.
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

const INDIAN_NATIONAL_MOBILE = /^[6-9]\d{9}$/;

/**
 * Canonical `+91XXXXXXXXXX` for an Indian mobile, or null.
 *
 * Accepts the national 10-digit form, a leading 0 (STD trunk) and the 91 /
 * +91 country code. Spaces, dashes, dots and brackets are ignored. Storing one
 * canonical form keeps OTP lookup and customer matching consistent.
 */
export function normalizeIndianMobile(value: string): string | null {
  const compact = value.replace(/[\s().-]/g, "");
  let national = compact;

  if (compact.startsWith("+91")) {
    national = compact.slice(3);
  } else if (compact.startsWith("91") && compact.length === 12) {
    national = compact.slice(2);
  } else if (compact.startsWith("0") && compact.length === 11) {
    national = compact.slice(1);
  }

  return INDIAN_NATIONAL_MOBILE.test(national) ? `+91${national}` : null;
}

/** A real calendar date, `YYYY-MM-DD`. */
export function isLocalDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }

  const [yearText = "", monthText = "", dayText = ""] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const check = new Date(Date.UTC(year, month - 1, day));

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/** Epoch milliseconds for an ISO instant with an offset, or null. */
export function parseInstant(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();

  if (!INSTANT_PATTERN.test(text)) {
    return null;
  }

  const time = Date.parse(text);

  return Number.isFinite(time) ? time : null;
}

/** Inclusive day count between two validated local dates. */
export function localDateSpan(from: string, to: string): number {
  const fromMs = Date.UTC(...toUtcParts(from));
  const toMs = Date.UTC(...toUtcParts(to));

  return Math.floor((toMs - fromMs) / 86_400_000) + 1;
}

function toUtcParts(date: string): [number, number, number] {
  const [yearText = "", monthText = "", dayText = ""] = date.split("-");

  return [Number(yearText), Number(monthText) - 1, Number(dayText)];
}
