/**
 * Pure slot generation for the booking engine (Phase 3).
 *
 * Domain rules (docs/SPEC.md §4 and §6): no network, no database and no clock
 * reads - "now" is an input - so every rule is deterministic and unit-testable.
 *
 * ## Time model
 *
 * Instants (`now`, time off, busy intervals) are UTC. Business rules (opening
 * hours, holidays, the slot grid) are wall-clock rules in the shop time zone
 * (`Asia/Kolkata` by default). Conversion uses `Intl.DateTimeFormat`: a UTC
 * instant is formatted into local parts, and a local wall time is resolved to
 * an instant by inverting the observed offset until it is stable. Asia/Kolkata
 * has no DST; the algorithm still copes with DST zones by skipping local times
 * that do not exist.
 *
 * ## Input shapes
 *
 * Types mirror the database rows (`working_hours`, `time_off`, `holidays`,
 * `settings`, `services`) with camelCase field names. Callers pass one staff
 * member's already-active working-hours rows. Malformed input returns `[]`
 * (fail closed) instead of throwing.
 *
 * ## Assumptions
 *
 * - Weekdays are 0 = Sunday ... 6 = Saturday, matching Postgres `extract(dow)`.
 * - Several working-hours rows may share a weekday: they are shifts, and the
 *   gaps between them are breaks (lunch). Overlapping or touching rows merge
 *   into one continuous window; slots are unique.
 * - Holiday special hours clip each shift (intersection). They never create
 *   availability where no staff working hours exist.
 * - A slot start must be at least the minimum notice after `now` and at most
 *   the book-ahead horizon after `now` (both boundaries inclusive).
 * - Busy intervals already include the buffers of existing appointments; the
 *   candidate interval is service duration + clean-up buffer.
 * - Time off blocks the clean-up buffer as well as the service.
 * - ISO instants must carry an explicit offset (`Z` or `+05:30`): a zone-less
 *   string would be parsed in the server's local zone and break determinism.
 * - Minute settings are whole numbers (the database stores integers).
 */

/** Business time zone when the caller does not pass one. */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;

/** 0 = Sunday ... 6 = Saturday, matching Postgres `extract(dow)`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A UTC instant: a `Date`, or an ISO-8601 string with an explicit offset
 * (for example `2026-01-05T09:00:00+05:30` or `2026-01-05T03:30:00.000Z`).
 */
export type Instant = Date | string;

/** One `working_hours` row (already filtered to active rows by the caller). */
export interface WorkingHours {
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: Weekday;
  /** Local wall time, `HH:MM` or `HH:MM:SS` (Postgres `time`). */
  opensAt: string;
  /** Local wall time, `HH:MM` or `HH:MM:SS`; must be after `opensAt`. */
  closesAt: string;
}

/** One `time_off` row: an absence such as lunch, a break or a day off. */
export interface TimeOff {
  startsAt: Instant;
  endsAt: Instant;
}

/**
 * One `holidays` row. Either the shop is closed all day, or it opens for
 * special hours that clip the normal working hours.
 */
export interface Holiday {
  /** Local calendar date in the shop time zone, `YYYY-MM-DD`. */
  date: string;
  /** `true` closes the day; `false` requires `opensAt` and `closesAt`. */
  isClosed: boolean;
  /** Special opening time, local wall time. Required when `isClosed` is false. */
  opensAt?: string | null;
  /** Special closing time, local wall time. Required when `isClosed` is false. */
  closesAt?: string | null;
}

/** The booked service. A multi-service booking passes the summed duration. */
export interface ServiceTiming {
  durationMinutes: number;
  /**
   * Clean-up buffer after the service. When omitted, the shop setting
   * `cleanupBufferMinutes` is used (and 0 when that is omitted too).
   */
  bufferMinutes?: number;
}

/**
 * An occupied interval for the staff member, `[startsAt, endsAt)`, with the
 * buffers of existing appointments already included (an appointment's
 * `blocked_until`). Holds, confirmed bookings and walk-ins all arrive here.
 */
export interface BusyInterval {
  startsAt: Instant;
  endsAt: Instant;
}

/** The shop settings that shape the slot grid (SPEC §6). */
export interface SlotSettings {
  /** Grid step in minutes, aligned from each shift's opening time. */
  slotStepMinutes: number;
  /** A slot may not start sooner than this after `now`. */
  minNoticeMinutes: number;
  /** A slot may not start later than this many days after `now`. */
  bookAheadDays: number;
  /** Default clean-up buffer when the service does not carry one. */
  cleanupBufferMinutes?: number;
  /** IANA time zone. Defaults to `Asia/Kolkata`. */
  timeZone?: string;
}

/** Everything the engine needs. All values are decided by the server. */
export interface GenerateSlotsInput {
  /** First local calendar date to generate, `YYYY-MM-DD` (inclusive). */
  from: string;
  /** Last local calendar date to generate, `YYYY-MM-DD` (inclusive). */
  to: string;
  workingHours: readonly WorkingHours[];
  timeOff?: readonly TimeOff[];
  holidays?: readonly Holiday[];
  busy?: readonly BusyInterval[];
  service: ServiceTiming;
  settings: SlotSettings;
  /** The current instant, passed in so the module never reads the clock. */
  now: Date;
}

interface LocalDate {
  year: number;
  month: number;
  day: number;
}

interface Shift {
  weekday: number;
  /** Seconds after local midnight. */
  opens: number;
  /** Seconds after local midnight. */
  closes: number;
}

interface Interval {
  start: number;
  end: number;
}

interface HolidayWindow {
  isClosed: boolean;
  opens: number | null;
  closes: number | null;
}

interface ParsedInput {
  from: LocalDate;
  to: LocalDate;
  shifts: Shift[];
  timeOff: Interval[];
  busy: Interval[];
  holidays: Map<string, HolidayWindow>;
  serviceSeconds: number;
  bufferSeconds: number;
  stepSeconds: number;
  minNoticeMs: number;
  horizonMs: number;
  timeZone: string;
}

/**
 * Returns bookable slot start instants for the date range, ascending.
 *
 * A slot is bookable when `[start, start + duration + buffer)` fits entirely
 * inside a shift (after holiday clipping), starts on the step grid from the
 * shift opening, respects minimum notice and the book-ahead horizon, and
 * overlaps neither a busy interval nor time off.
 */
export function generateSlots(input: GenerateSlotsInput): Date[] {
  const parsed = parseInput(input);
  if (!parsed) {
    return [];
  }

  const {
    from,
    to,
    shifts,
    timeOff,
    busy,
    holidays,
    serviceSeconds,
    bufferSeconds,
    stepSeconds,
    minNoticeMs,
    horizonMs,
    timeZone,
  } = parsed;
  const blockedSeconds = serviceSeconds + bufferSeconds;
  const slots: Date[] = [];
  const seen = new Set<number>();
  const lastDay = localDateOrdinal(to);

  for (let cursor = localDateOrdinal(from); cursor <= lastDay; cursor += MS_PER_DAY) {
    const day = new Date(cursor);
    const year = day.getUTCFullYear();
    const month = day.getUTCMonth() + 1;
    const date = day.getUTCDate();
    const weekday = day.getUTCDay();
    const holiday = holidays.get(localDateKey(year, month, date));

    if (holiday?.isClosed) {
      continue;
    }

    const dayWindows = mergeWindows(
      shifts
        .filter((shift) => shift.weekday === weekday)
        .map((shift) => ({
          opens: holiday ? Math.max(shift.opens, holiday.opens ?? shift.opens) : shift.opens,
          closes: holiday ? Math.min(shift.closes, holiday.closes ?? shift.closes) : shift.closes,
        }))
        .filter((window) => window.closes > window.opens),
    );

    for (const window of dayWindows) {
      const opens = window.opens;
      const closes = window.closes;

      // The grid is aligned from the (effective) opening time of this window.
      for (let offset = 0; ; offset += stepSeconds) {
        const starts = opens + offset;
        if (starts + blockedSeconds > closes) {
          break;
        }

        const startMs = wallTimeToUtcMs(year, month, date, starts, timeZone);
        if (startMs === null) {
          continue;
        }
        if (startMs < minNoticeMs || startMs > horizonMs) {
          continue;
        }

        const endMs = startMs + blockedSeconds * MS_PER_SECOND;
        if (overlapsAny(startMs, endMs, busy) || overlapsAny(startMs, endMs, timeOff)) {
          continue;
        }
        if (seen.has(startMs)) {
          continue;
        }

        seen.add(startMs);
        slots.push(new Date(startMs));
      }
    }
  }

  slots.sort((a, b) => a.getTime() - b.getTime());
  return slots;
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isPositiveInteger(value: unknown): value is number {
  return isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return isInteger(value) && value >= 0;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
// An ISO instant is only accepted with an explicit offset: without one,
// Date.parse would use the server's local zone and the result would differ
// between machines.
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

function parseLocalDate(value: unknown): LocalDate | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  // Date.UTC normalises impossible dates (2026-02-30 -> 2026-03-02); the
  // round-trip check rejects them.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function localDateOrdinal(date: LocalDate): number {
  return Date.UTC(date.year, date.month - 1, date.day);
}

function localDateKey(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

/**
 * Seconds after local midnight for a Postgres `time` value, or null when the
 * value is malformed.
 *
 * This is the one wall-time parser in the domain: it accepts `HH:MM`,
 * `HH:MM:SS` and a fractional `HH:MM:SS.ffffff`. PostgREST serialises a `time`
 * column as `HH:MM:SS` (`select to_json('09:00'::time)` = `"09:00:00"`), while
 * SQL seeds and tests often write `HH:MM`; both are the same wall time.
 */
export function parseTimeToSeconds(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  if (minutes > 59 || seconds > 59) {
    return null;
  }
  // Postgres allows `24:00` as an end-of-day time; nothing else may exceed 23.
  if (hours > 23 && !(hours === 24 && minutes === 0 && seconds === 0)) {
    return null;
  }
  return hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds;
}

function parseInstant(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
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

function parseInterval(value: unknown): Interval | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as TimeOff;
  const start = parseInstant(row.startsAt);
  const end = parseInstant(row.endsAt);
  if (start === null || end === null || end <= start) {
    return null;
  }
  return { start, end };
}

function parseIntervals(rows: unknown): Interval[] | null {
  if (rows === undefined || rows === null) {
    return [];
  }
  if (!Array.isArray(rows)) {
    return null;
  }
  const intervals: Interval[] = [];
  for (const row of rows) {
    const parsed = parseInterval(row);
    if (!parsed) {
      return null;
    }
    intervals.push(parsed);
  }
  return intervals;
}

function parseShift(value: unknown): Shift | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as WorkingHours;
  const weekday = row.weekday;
  if (!isInteger(weekday) || weekday < 0 || weekday > 6) {
    return null;
  }
  const opens = parseTimeToSeconds(row.opensAt);
  const closes = parseTimeToSeconds(row.closesAt);
  if (opens === null || closes === null || closes <= opens) {
    return null;
  }
  return { weekday, opens, closes };
}

function parseShifts(rows: unknown): Shift[] | null {
  if (!Array.isArray(rows)) {
    return null;
  }
  const shifts: Shift[] = [];
  for (const row of rows) {
    const parsed = parseShift(row);
    if (!parsed) {
      return null;
    }
    shifts.push(parsed);
  }
  return shifts;
}

function parseHoliday(value: unknown): { dateKey: string; window: HolidayWindow } | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Holiday;
  const date = parseLocalDate(row.date);
  if (!date) {
    return null;
  }
  if (typeof row.isClosed !== "boolean") {
    return null;
  }
  const dateKey = localDateKey(date.year, date.month, date.day);
  if (row.isClosed) {
    return { dateKey, window: { isClosed: true, opens: null, closes: null } };
  }
  const opens = parseTimeToSeconds(row.opensAt);
  const closes = parseTimeToSeconds(row.closesAt);
  if (opens === null || closes === null || closes <= opens) {
    return null;
  }
  return { dateKey, window: { isClosed: false, opens, closes } };
}

function parseHolidays(rows: unknown): Map<string, HolidayWindow> | null {
  if (rows === undefined || rows === null) {
    return new Map();
  }
  if (!Array.isArray(rows)) {
    return null;
  }
  const holidays = new Map<string, HolidayWindow>();
  for (const row of rows) {
    const parsed = parseHoliday(row);
    if (!parsed) {
      return null;
    }
    // holiday_date is unique in the database; duplicates are malformed input.
    if (holidays.has(parsed.dateKey)) {
      return null;
    }
    holidays.set(parsed.dateKey, parsed.window);
  }
  return holidays;
}

function parseInput(input: GenerateSlotsInput): ParsedInput | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const from = parseLocalDate(input.from);
  const to = parseLocalDate(input.to);
  if (!from || !to || localDateOrdinal(from) > localDateOrdinal(to)) {
    return null;
  }

  if (!(input.now instanceof Date)) {
    return null;
  }
  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) {
    return null;
  }

  const service = input.service;
  if (!service || typeof service !== "object" || !isPositiveInteger(service.durationMinutes)) {
    return null;
  }

  const settings = input.settings;
  if (!settings || typeof settings !== "object") {
    return null;
  }
  if (
    !isPositiveInteger(settings.slotStepMinutes) ||
    !isNonNegativeInteger(settings.minNoticeMinutes) ||
    !isNonNegativeInteger(settings.bookAheadDays)
  ) {
    return null;
  }

  const timeZone = settings.timeZone ?? DEFAULT_TIME_ZONE;
  if (typeof timeZone !== "string" || zonedFormatter(timeZone) === null) {
    return null;
  }

  let bufferMinutes = 0;
  if (service.bufferMinutes !== undefined) {
    if (!isNonNegativeInteger(service.bufferMinutes)) {
      return null;
    }
    bufferMinutes = service.bufferMinutes;
  } else if (settings.cleanupBufferMinutes !== undefined) {
    if (!isNonNegativeInteger(settings.cleanupBufferMinutes)) {
      return null;
    }
    bufferMinutes = settings.cleanupBufferMinutes;
  }

  const shifts = parseShifts(input.workingHours ?? []);
  if (!shifts) {
    return null;
  }

  const timeOff = parseIntervals(input.timeOff);
  if (!timeOff) {
    return null;
  }

  const busy = parseIntervals(input.busy);
  if (!busy) {
    return null;
  }

  const holidays = parseHolidays(input.holidays);
  if (!holidays) {
    return null;
  }

  return {
    from,
    to,
    shifts,
    timeOff,
    busy,
    holidays,
    serviceSeconds: service.durationMinutes * SECONDS_PER_MINUTE,
    bufferSeconds: bufferMinutes * SECONDS_PER_MINUTE,
    stepSeconds: settings.slotStepMinutes * SECONDS_PER_MINUTE,
    minNoticeMs: nowMs + settings.minNoticeMinutes * MS_PER_MINUTE,
    horizonMs: nowMs + settings.bookAheadDays * MS_PER_DAY,
    timeZone,
  };
}

function overlapsAny(startMs: number, endMs: number, intervals: readonly Interval[]): boolean {
  for (const interval of intervals) {
    if (startMs < interval.end && endMs > interval.start) {
      return true;
    }
  }
  return false;
}

interface Window {
  opens: number;
  closes: number;
}

/** Sorts windows and merges overlapping or touching ones into continuous blocks. */
function mergeWindows(windows: readonly Window[]): Window[] {
  const sorted = [...windows].sort((a, b) => a.opens - b.opens || a.closes - b.closes);
  const merged: Window[] = [];
  for (const window of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && window.opens <= previous.closes) {
      previous.closes = Math.max(previous.closes, window.closes);
    } else {
      merged.push({ opens: window.opens, closes: window.closes });
    }
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Time zone conversion (Intl-based, no dependency)
// ---------------------------------------------------------------------------

interface ClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function zonedFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = formatters.get(timeZone);
  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    // Invalid IANA zone name.
    formatter = null;
  }

  formatters.set(timeZone, formatter);
  return formatter;
}

/** The wall-clock parts of an instant in the given zone, or null if invalid. */
function zonedParts(instant: Date, timeZone: string): ClockParts | null {
  if (!Number.isFinite(instant.getTime())) {
    return null;
  }
  const formatter = zonedFormatter(timeZone);
  if (!formatter) {
    return null;
  }

  let year: number | undefined;
  let month: number | undefined;
  let day: number | undefined;
  let hour: number | undefined;
  let minute: number | undefined;
  let second: number | undefined;

  for (const part of formatter.formatToParts(instant)) {
    const value = Number(part.value);
    switch (part.type) {
      case "year":
        year = value;
        break;
      case "month":
        month = value;
        break;
      case "day":
        day = value;
        break;
      case "hour":
        hour = value;
        break;
      case "minute":
        minute = value;
        break;
      case "second":
        second = value;
        break;
      default:
        break;
    }
  }

  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return null;
  }

  // Some engines report midnight as 24 even with h23; normalise defensively.
  return { year, month, day, hour: hour === 24 ? 0 : hour, minute, second };
}

/**
 * Resolves a local wall time to a UTC instant (epoch milliseconds).
 *
 * Starts by reading the wall time as if it were UTC, measures the zone offset
 * at that guess, and corrects; repeating converges for normal times. Returns
 * null for a wall time that does not exist (a DST gap), so the slot is skipped.
 */
function wallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  secondsOfDay: number,
  timeZone: string,
): number | null {
  const hour = Math.floor(secondsOfDay / SECONDS_PER_HOUR);
  const minute = Math.floor((secondsOfDay % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const second = secondsOfDay % SECONDS_PER_MINUTE;
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(target)) {
    return null;
  }

  let guess = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(guess), timeZone);
    if (!parts) {
      return null;
    }
    const observed = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const difference = target - observed;
    if (difference === 0) {
      return guess;
    }
    guess += difference;
  }

  return null;
}

/**
 * Resolves a local wall time (`YYYY-MM-DD` and `HH:MM` or `HH:MM:SS`) in an
 * IANA zone to a UTC instant, or null when either input is malformed or the
 * wall time does not exist (a DST gap). Reuses the slot engine's time parser
 * and offset inversion, so there is one local-time implementation in the
 * product: a PostgREST `time` value (`"09:00:00"`) resolves exactly like the
 * SQL seed form (`"09:00"`).
 */
export function localTimeToInstant(
  dateKey: string,
  time: string,
  timeZone: string,
): Date | null {
  const date = parseLocalDate(dateKey);
  const secondsOfDay = parseTimeToSeconds(time);

  if (date === null || secondsOfDay === null) {
    return null;
  }

  const ms = wallTimeToUtcMs(
    date.year,
    date.month,
    date.day,
    secondsOfDay,
    timeZone,
  );

  return ms === null ? null : new Date(ms);
}
