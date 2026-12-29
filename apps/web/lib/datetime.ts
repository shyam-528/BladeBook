/**
 * Date and time helpers for the customer booking UI.
 *
 * Everything the customer sees is in the shop's time zone (Asia/Kolkata,
 * docs/AGENTS.md), while API instants stay UTC ISO strings. These helpers only
 * format and do calendar arithmetic - they never decide availability or
 * prices, which stay on the server (docs/SPEC.md §2 rule 2).
 */

/** Cached Intl formatters: creating one per render is expensive. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const cacheKey = `${key}\n${JSON.stringify(options)}`;
  const cached = formatters.get(cacheKey);

  if (cached) {
    return cached;
  }

  const created = new Intl.DateTimeFormat(key, options);
  formatters.set(cacheKey, created);

  return created;
}

function toDate(instant: Date | string): Date | null {
  const date = typeof instant === "string" ? new Date(instant) : instant;

  return Number.isNaN(date.getTime()) ? null : date;
}

/** YYYY-MM-DD for an instant in the given IANA zone; "" for an invalid input. */
export function localDateKey(instant: Date | string, timeZone: string): string {
  const date = toDate(instant);

  if (date === null) {
    return "";
  }

  const parts = formatter("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Today's date key in the shop zone. */
export function todayKey(timeZone: string, now: Date = new Date()): string {
  return localDateKey(now, timeZone);
}

/** Adds calendar days to a YYYY-MM-DD key (month and year roll over). */
export function addDays(key: string, days: number): string {
  const date = new Date(`${key}T12:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    return key;
  }

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

/** 0 (Sunday) to 6 (Saturday) for a YYYY-MM-DD key; null when invalid. */
export function weekdayOf(key: string): number | null {
  const date = new Date(`${key}T12:00:00.000Z`);

  return Number.isNaN(date.getTime()) ? null : date.getUTCDay();
}

/**
 * "Wed 10 Dec" for a calendar date key. Formatted in UTC on purpose: the key
 * already names a local date, so no zone conversion is wanted here.
 */
export function formatDateKey(key: string, language: "en" | "ta" = "en"): string {
  const date = new Date(`${key}T12:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    return key;
  }

  return formatter(language === "ta" ? "ta-IN" : "en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

/** "Wednesday 10 December 2026" for a calendar date key. */
export function formatDateKeyLong(key: string, language: "en" | "ta" = "en"): string {
  const date = new Date(`${key}T12:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    return key;
  }

  return formatter(language === "ta" ? "ta-IN" : "en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** "10:30 AM" for an instant in the shop zone. */
export function formatTimeInZone(
  instant: string | Date,
  timeZone: string,
  language: "en" | "ta" = "en",
): string {
  const date = toDate(instant);

  if (date === null) {
    return "";
  }

  return formatter(language === "ta" ? "ta-IN" : "en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

/** "Wed 10 Dec" for an instant in the shop zone. */
export function formatDateInZone(
  instant: string | Date,
  timeZone: string,
  language: "en" | "ta" = "en",
): string {
  const date = toDate(instant);

  if (date === null) {
    return "";
  }

  return formatter(language === "ta" ? "ta-IN" : "en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
}

/** "Wednesday 10 December 2026" for an instant in the shop zone. */
export function formatDateLongInZone(
  instant: string | Date,
  timeZone: string,
  language: "en" | "ta" = "en",
): string {
  const date = toDate(instant);

  if (date === null) {
    return "";
  }

  return formatter(language === "ta" ? "ta-IN" : "en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** 0-23 hour of an instant in the shop zone; 0 for an invalid input. */
export function hourInZone(instant: string | Date, timeZone: string): number {
  const date = toDate(instant);

  if (date === null) {
    return 0;
  }

  const hour = formatter("en-GB", { timeZone, hour: "numeric", hourCycle: "h23" }).format(date);

  return Number.parseInt(hour, 10) || 0;
}

export type PartOfDay = "morning" | "afternoon" | "evening";

/** Presentation grouping for the time grid: before noon, before 5 PM, later. */
export function partOfDay(instant: string | Date, timeZone: string): PartOfDay {
  const hour = hourInZone(instant, timeZone);

  return hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
}

/**
 * The first date at or after `key` that is not the shop's weekly off.
 * Calendar only - whether the day has free slots is still the server's answer.
 */
export function nextOpenDate(key: string, closedWeekday: number | null): string {
  let candidate = key;

  for (let index = 0; index < 7; index += 1) {
    if (closedWeekday === null || weekdayOf(candidate) !== closedWeekday) {
      return candidate;
    }

    candidate = addDays(candidate, 1);
  }

  return key;
}

/** "mm:ss" for a remaining duration, rounded up so it never jumps early. */
export function formatCountdown(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
