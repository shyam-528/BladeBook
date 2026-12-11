/**
 * Input validation for the booking API.
 *
 * The task brief assumed Zod was already installed, but it is not a direct
 * dependency of apps/web (pnpm's strict node_modules makes the transitive copy
 * unreachable), and Phase 3 adds no dependencies. These small, explicit
 * parsers cover the same ground: unknown fields are dropped, never trusted,
 * and every value is checked before it reaches the database.
 *
 * Money, duration and price are deliberately absent from every input type:
 * the server recomputes them from database rows (docs/SPEC.md §2 rule 2).
 */

export type Parsed<T> =
  { ok: true; value: T } | { ok: false; message: string; fields?: Record<string, string> };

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid<T>(message: string, fields?: Record<string, string>): Parsed<T> {
  return fields === undefined ? { ok: false, message } : { ok: false, message, fields };
}

export interface AvailabilityQuery {
  service: string;
  from: string;
  to: string;
  staffId?: string;
}

/** `GET /api/v1/availability?service=...&date=...|from=...&to=...&staff=...` */
export function parseAvailabilityQuery(params: URLSearchParams): Parsed<AvailabilityQuery> {
  const fields: Record<string, string> = {};
  const service = (params.get("service") ?? "").trim();

  if (service.length === 0) {
    fields.service = "service is required";
  } else if (service.length > 200) {
    fields.service = "service must be at most 200 characters";
  }

  const date = params.get("date");
  const fromParam = params.get("from");
  const toParam = params.get("to");
  let from = "";
  let to = "";

  if (date !== null) {
    if (fromParam !== null || toParam !== null) {
      fields.date = "use either date, or from and to";
    }
    from = date.trim();
    to = date.trim();
  } else if (fromParam !== null && toParam !== null) {
    from = fromParam.trim();
    to = toParam.trim();
  } else {
    fields.date = "provide date, or both from and to";
  }

  if (from.length > 0 && !isLocalDate(from)) {
    fields.from = "from must be a real date, YYYY-MM-DD";
  }

  if (to.length > 0 && !isLocalDate(to)) {
    fields.to = "to must be a real date, YYYY-MM-DD";
  }

  if (
    fields.from === undefined &&
    fields.to === undefined &&
    from.length > 0 &&
    to.length > 0 &&
    from <= to
  ) {
    const span = localDateSpan(from, to);

    if (span > MAX_AVAILABILITY_DAYS) {
      fields.to = `the range must be at most ${MAX_AVAILABILITY_DAYS} days`;
    }
  } else if (
    fields.from === undefined &&
    fields.to === undefined &&
    from.length > 0 &&
    to.length > 0
  ) {
    fields.to = "to must not be before from";
  }

  const staff = (params.get("staff") ?? "").trim();
  let staffId: string | undefined;

  if (staff.length > 0) {
    if (!isUuid(staff)) {
      fields.staff = "staff must be a uuid";
    } else {
      staffId = staff;
    }
  }

  if (Object.keys(fields).length > 0) {
    return invalid("Check the availability query parameters.", fields);
  }

  return staffId === undefined
    ? { ok: true, value: { service, from, to } }
    : { ok: true, value: { service, from, to, staffId } };
}

export interface CreateHoldBody {
  serviceId: string;
  startsAt: string;
  staffId?: string;
  anyBarber?: boolean;
}

/**
 * `POST /api/v1/holds`.
 *
 * Only these four fields are read; anything else in the body (price,
 * duration, status, customer, ...) is ignored by construction.
 */
export function parseCreateHoldBody(body: unknown): Parsed<CreateHoldBody> {
  if (!isRecord(body)) {
    return invalid("Request body must be a JSON object.");
  }

  const fields: Record<string, string> = {};
  const serviceId = typeof body.serviceId === "string" ? body.serviceId.trim() : "";

  if (serviceId.length === 0) {
    fields.serviceId = "serviceId is required";
  } else if (serviceId.length > 200) {
    fields.serviceId = "serviceId must be at most 200 characters";
  }

  const startsAt = typeof body.startsAt === "string" ? body.startsAt.trim() : "";

  if (startsAt.length === 0) {
    fields.startsAt = "startsAt is required";
  } else if (parseInstant(startsAt) === null) {
    fields.startsAt = "startsAt must be an ISO instant with an offset";
  }

  const staffIdRaw = body.staffId;
  let staffId: string | undefined;

  if (staffIdRaw !== undefined && staffIdRaw !== null) {
    if (typeof staffIdRaw !== "string" || !isUuid(staffIdRaw)) {
      fields.staffId = "staffId must be a uuid";
    } else {
      staffId = staffIdRaw;
    }
  }

  const anyBarberRaw = body.anyBarber;
  let anyBarber: boolean | undefined;

  if (anyBarberRaw !== undefined && anyBarberRaw !== null) {
    if (typeof anyBarberRaw !== "boolean") {
      fields.anyBarber = "anyBarber must be a boolean";
    } else {
      anyBarber = anyBarberRaw;
    }
  }

  if (staffId !== undefined && anyBarber === true) {
    fields.anyBarber = "use either staffId or anyBarber, not both";
  }

  if (staffId === undefined && anyBarber === false) {
    fields.anyBarber = "anyBarber false needs a staffId";
  }

  if (Object.keys(fields).length > 0) {
    return invalid("Check the hold request body.", fields);
  }

  const value: CreateHoldBody = { serviceId, startsAt };

  if (staffId !== undefined) {
    value.staffId = staffId;
  } else {
    // Default to any barber when no specific barber is requested.
    value.anyBarber = true;
  }

  return { ok: true, value };
}
