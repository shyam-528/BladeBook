/**
 * Walk-in queue and wait estimates (Phase 3 T5).
 *
 * Pure and deterministic: no database, no network and no clock reads. The
 * caller passes `now`, the staff on duty with their shifts, every booked
 * interval and the current queue entries (docs/SPEC.md §4).
 *
 * ## The estimate rule
 *
 * A walk-in never pushes a booked appointment back. For each barber the day is
 * a set of shifts with fixed occupied intervals (booked appointments, time off
 * and the person already in the chair). Waiting walk-ins are placed, in join
 * order, into the earliest gap that fits their real service duration plus the
 * clean-up buffer. A new walk-in is then placed into the earliest remaining
 * gap across the eligible barbers. When no gap fits, the estimate is `null`
 * ("unknown"), never a made-up number.
 *
 * Only `waiting`, `called` and `in_service` entries take part. `completed`,
 * `cancelled` and `no_show` entries are skipped. An entry with a barber
 * preference can only use that barber; without one it uses any eligible barber.
 *
 * Minute values are whole numbers. Instants are UTC and must carry an explicit
 * offset when passed as strings; a zone-less string would be parsed in the
 * server's local zone and break determinism.
 */

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_DAY = 1_440;
const DEFAULT_HORIZON_MINUTES = MINUTES_PER_DAY;

/** A UTC instant: a `Date`, or an ISO string with an explicit offset. */
export type Instant = Date | string;

/** `walkin_queue.status` in the database. */
export type WalkinStatus =
  "waiting" | "called" | "in_service" | "completed" | "cancelled" | "no_show";

/** An occupied interval, `[startsAt, endsAt)`. */
export interface QueueInterval {
  startsAt: Instant;
  endsAt: Instant;
}

/** The duration of the service plus the clean-up buffer after it. */
export interface QueueServiceTiming {
  /** Catalogue id, used to match a walk-in to a barber who performs it. */
  serviceId?: string;
  durationMinutes: number;
  /** Defaults to 0 when the caller does not pass the shop buffer. */
  bufferMinutes?: number;
}

/** One barber on duty for the day being estimated. */
export interface QueueStaff {
  staffId: string;
  /** Working windows for the day, local-date resolved by the caller. */
  shifts: readonly QueueInterval[];
  /**
   * Fixed occupied intervals: booked appointments (`blocked_until` includes
   * their buffer) and time off. They are never moved or shortened.
   */
  busy?: readonly QueueInterval[];
  /**
   * Services this barber performs. Omitted means "no skill filter", which is
   * only for a caller that has already filtered the list.
   */
  serviceIds?: readonly string[];
}

/** One `walkin_queue` row, already limited to the fields the engine needs. */
export interface QueueEntry {
  id: string;
  status: WalkinStatus;
  joinedAt: Instant;
  service: QueueServiceTiming;
  /** Preferred barber; `null` or omitted means any barber. */
  staffId?: string | null;
  /** Required for `in_service`; `null` is treated as "started now". */
  startedAt?: Instant | null;
}

/** A waiting entry's projected place in the day, or nulls when none fits. */
export interface QueueProjection {
  entryId: string;
  staffId: string | null;
  /** ISO instant; null when no gap fits inside the shifts and horizon. */
  startsAt: string | null;
  waitMinutes: number | null;
}

/** An entry currently in the chair. */
export interface ServingEntry {
  entryId: string;
  staffId: string | null;
  startedAt: string;
}

/** The estimated place for a new walk-in, or null when unknown. */
export interface WalkInEstimate {
  staffId: string;
  startsAt: string;
  waitMinutes: number;
}

export interface QueueScheduleInput {
  now: Date;
  staff: readonly QueueStaff[];
  /** All current rows; only active statuses take part. */
  entries?: readonly QueueEntry[];
  /** A walk-in not yet inserted, estimated after the existing queue. */
  newEntry?: {
    service: QueueServiceTiming;
    staffId?: string | null;
  };
  /** Look-ahead limit. Defaults to 24 hours. */
  horizonMinutes?: number;
}

export interface QueueSchedule {
  /** True when at least one shift covers `now`: the shop is open. */
  open: boolean;
  serving: ServingEntry[];
  /** Waiting and called entries, in join order, with their projections. */
  projected: QueueProjection[];
  /** The new walk-in's projection, when `newEntry` was passed and a gap fits. */
  next: WalkInEstimate | null;
}

interface ParsedInterval {
  start: number;
  end: number;
}

interface StaffTimeline {
  staffId: string;
  shifts: ParsedInterval[];
  busy: ParsedInterval[];
  /** Null means the caller did not supply a skill filter. */
  serviceIds: ReadonlySet<string> | null;
}

interface ParsedEntry {
  id: string;
  status: WalkinStatus;
  joinedAt: number;
  serviceId: string | null;
  durationMs: number;
  bufferMs: number;
  staffId: string | null;
  startedAt: number | null;
}

const ACTIVE_STATUSES: ReadonlySet<WalkinStatus> = new Set(["waiting", "called", "in_service"]);

// Same rule as lib/domain/slots.ts: an instant must carry an explicit offset.
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isPositiveInteger(value: unknown): value is number {
  return isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return isInteger(value) && value >= 0;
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

function parseInterval(value: unknown): ParsedInterval | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const row = value as QueueInterval;
  const start = parseInstant(row.startsAt);
  const end = parseInstant(row.endsAt);

  if (start === null || end === null || end <= start) {
    return null;
  }

  return { start, end };
}

function parseIntervals(rows: unknown): ParsedInterval[] | null {
  if (rows === undefined || rows === null) {
    return [];
  }

  if (!Array.isArray(rows)) {
    return null;
  }

  const intervals: ParsedInterval[] = [];
  for (const row of rows) {
    const parsed = parseInterval(row);
    if (!parsed) {
      return null;
    }
    intervals.push(parsed);
  }

  return mergeIntervals(intervals);
}

function parseServiceTiming(value: unknown): { durationMs: number; bufferMs: number } | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const service = value as QueueServiceTiming;
  if (!isPositiveInteger(service.durationMinutes)) {
    return null;
  }

  const buffer = service.bufferMinutes ?? 0;
  if (!isNonNegativeInteger(buffer)) {
    return null;
  }

  return {
    durationMs: service.durationMinutes * MS_PER_MINUTE,
    bufferMs: buffer * MS_PER_MINUTE,
  };
}

function mergeIntervals(intervals: readonly ParsedInterval[]): ParsedInterval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: ParsedInterval[] = [];

  for (const interval of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }

  return merged;
}

function normalizeStaff(rows: readonly QueueStaff[]): StaffTimeline[] | null {
  if (!Array.isArray(rows)) {
    return null;
  }

  const timelines: StaffTimeline[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (!row || typeof row !== "object" || typeof row.staffId !== "string") {
      return null;
    }

    const staffId = row.staffId.trim();
    if (staffId.length === 0 || seen.has(staffId)) {
      return null;
    }

    const shifts = parseIntervals(row.shifts);
    const busy = parseIntervals(row.busy ?? []);
    if (shifts === null || busy === null) {
      return null;
    }

    const serviceIds = parseServiceIds(row.serviceIds);
    if (serviceIds === undefined) {
      return null;
    }

    seen.add(staffId);
    timelines.push({ staffId, shifts, busy, serviceIds });
  }

  return timelines.sort((a, b) => (a.staffId < b.staffId ? -1 : a.staffId > b.staffId ? 1 : 0));
}

/** Null when omitted, a set when supplied, undefined when malformed. */
function parseServiceIds(value: unknown): ReadonlySet<string> | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }

  if (!Array.isArray(value)) {
    return undefined;
  }

  const ids = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || id.trim().length === 0) {
      return undefined;
    }
    ids.add(id.trim());
  }

  return ids;
}

function normalizeEntries(rows: readonly QueueEntry[]): ParsedEntry[] | null {
  if (!Array.isArray(rows)) {
    return null;
  }

  const entries: ParsedEntry[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (!row || typeof row !== "object" || typeof row.id !== "string") {
      return null;
    }

    if (!isWalkinStatus(row.status)) {
      return null;
    }

    if (!ACTIVE_STATUSES.has(row.status)) {
      continue;
    }

    const id = row.id.trim();
    if (id.length === 0 || seen.has(id)) {
      return null;
    }

    const joinedAt = parseInstant(row.joinedAt);
    const timing = parseServiceTiming(row.service);
    if (joinedAt === null || timing === null) {
      return null;
    }

    const startedAt =
      row.startedAt === undefined || row.startedAt === null ? null : parseInstant(row.startedAt);

    if (row.status === "in_service" && row.startedAt !== undefined && row.startedAt !== null) {
      if (startedAt === null) {
        return null;
      }
    }

    seen.add(id);
    entries.push({
      id,
      status: row.status,
      joinedAt,
      serviceId:
        typeof row.service.serviceId === "string" && row.service.serviceId.trim().length > 0
          ? row.service.serviceId.trim()
          : null,
      durationMs: timing.durationMs,
      bufferMs: timing.bufferMs,
      staffId: typeof row.staffId === "string" ? row.staffId : null,
      startedAt,
    });
  }

  return entries.sort(compareEntries);
}

function isWalkinStatus(value: unknown): value is WalkinStatus {
  return (
    value === "waiting" ||
    value === "called" ||
    value === "in_service" ||
    value === "completed" ||
    value === "cancelled" ||
    value === "no_show"
  );
}

function compareEntries(a: ParsedEntry, b: ParsedEntry): number {
  if (a.joinedAt !== b.joinedAt) {
    return a.joinedAt - b.joinedAt;
  }

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Schedules the active queue and (optionally) a new walk-in.
 *
 * Returns `null` for malformed input - a bad row must not produce a confident
 * number. A valid but fully occupied day returns projections with nulls and a
 * `next` of null.
 */
export function scheduleQueue(input: QueueScheduleInput): QueueSchedule | null {
  if (!input || typeof input !== "object" || !(input.now instanceof Date)) {
    return null;
  }

  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) {
    return null;
  }

  const horizonMinutes = input.horizonMinutes ?? DEFAULT_HORIZON_MINUTES;
  if (!isNonNegativeInteger(horizonMinutes)) {
    return null;
  }

  const staff = normalizeStaff(input.staff ?? []);
  const entries = normalizeEntries(input.entries ?? []);
  if (staff === null || entries === null) {
    return null;
  }

  const horizonMs = nowMs + horizonMinutes * MS_PER_MINUTE;
  const timelines = new Map<string, ParsedInterval[]>();
  const shiftsByStaff = new Map<string, ParsedInterval[]>();
  const serviceIdsByStaff = new Map<string, ReadonlySet<string> | null>();
  for (const timeline of staff) {
    timelines.set(timeline.staffId, [...timeline.busy]);
    shiftsByStaff.set(timeline.staffId, timeline.shifts);
    serviceIdsByStaff.set(timeline.staffId, timeline.serviceIds);
  }

  const open = staff.some((timeline) =>
    timeline.shifts.some((shift) => nowMs >= shift.start && nowMs < shift.end),
  );

  const serving: ServingEntry[] = [];

  for (const entry of entries) {
    if (entry.status !== "in_service") {
      continue;
    }

    const start = entry.startedAt ?? nowMs;
    const end = start + entry.durationMs + entry.bufferMs;

    if (entry.staffId !== null && timelines.has(entry.staffId)) {
      timelines.get(entry.staffId)?.push({ start, end });
    } else {
      // An in-service walk-in must occupy a chair. Without a known barber the
      // safe reading is that every chair is busy until that service ends.
      for (const interval of timelines.values()) {
        interval.push({ start, end });
      }
    }

    serving.push({
      entryId: entry.id,
      staffId: entry.staffId,
      startedAt: new Date(start).toISOString(),
    });
  }

  const projected: QueueProjection[] = [];

  for (const entry of entries) {
    if (entry.status === "in_service") {
      continue;
    }

    const placed = placeEntry(
      timelines,
      shiftsByStaff,
      serviceIdsByStaff,
      entry,
      Math.max(nowMs, entry.joinedAt),
      horizonMs,
    );

    projected.push(
      placed === null
        ? {
            entryId: entry.id,
            staffId: null,
            startsAt: null,
            waitMinutes: null,
          }
        : {
            entryId: entry.id,
            staffId: placed.staffId,
            startsAt: new Date(placed.start).toISOString(),
            waitMinutes: minutesBetween(nowMs, placed.start),
          },
    );
  }

  let next: WalkInEstimate | null = null;

  if (input.newEntry !== undefined) {
    const timing = parseServiceTiming(input.newEntry.service);
    if (timing === null) {
      return null;
    }

    const preferred = typeof input.newEntry.staffId === "string" ? input.newEntry.staffId : null;
    const placed = open
      ? placeService(
          timelines,
          shiftsByStaff,
          serviceIdsByStaff,
          nowMs,
          typeof input.newEntry.service.serviceId === "string"
            ? input.newEntry.service.serviceId
            : null,
          timing.durationMs,
          timing.bufferMs,
          preferred,
          horizonMs,
        )
      : null;

    if (placed !== null) {
      next = {
        staffId: placed.staffId,
        startsAt: new Date(placed.start).toISOString(),
        waitMinutes: minutesBetween(nowMs, placed.start),
      };
    }
  }

  return { open, serving, projected, next };
}

interface Placed {
  staffId: string;
  start: number;
}

/** A missing catalogue id or skill list means no skill filter. */
function canPerform(
  serviceIds: ReadonlySet<string> | null,
  requiredServiceId: string | null,
): boolean {
  if (serviceIds === null || requiredServiceId === null) {
    return true;
  }

  return serviceIds.has(requiredServiceId);
}

function placeEntry(
  timelines: Map<string, ParsedInterval[]>,
  shiftsByStaff: Map<string, ParsedInterval[]>,
  serviceIdsByStaff: Map<string, ReadonlySet<string> | null>,
  entry: ParsedEntry,
  earliestMs: number,
  horizonMs: number,
): Placed | null {
  return placeService(
    timelines,
    shiftsByStaff,
    serviceIdsByStaff,
    earliestMs,
    entry.serviceId,
    entry.durationMs,
    entry.bufferMs,
    entry.staffId,
    horizonMs,
  );
}

/**
 * Finds the earliest start across eligible barbers. Ties go to the lower
 * staff id so the result is stable across processes. The chosen interval is
 * added to that barber's timeline, which is how later walk-ins see it.
 */
function placeService(
  timelines: Map<string, ParsedInterval[]>,
  shiftsByStaff: Map<string, ParsedInterval[]>,
  serviceIdsByStaff: Map<string, ReadonlySet<string> | null>,
  earliestMs: number,
  requiredServiceId: string | null,
  durationMs: number,
  bufferMs: number,
  preferredStaffId: string | null,
  horizonMs: number,
): Placed | null {
  const staffIds =
    preferredStaffId === null
      ? [...timelines.keys()].sort()
      : timelines.has(preferredStaffId)
        ? [preferredStaffId]
        : [];

  let best: Placed | null = null;

  for (const staffId of staffIds) {
    if (!canPerform(serviceIdsByStaff.get(staffId) ?? null, requiredServiceId)) {
      continue;
    }

    const busy = timelines.get(staffId);
    if (busy === undefined) {
      continue;
    }

    const shifts = shiftsByStaff.get(staffId) ?? [];
    const start = earliestFit(shifts, busy, earliestMs, durationMs + bufferMs, horizonMs);
    if (start === null) {
      continue;
    }

    if (best === null || start < best.start || (start === best.start && staffId < best.staffId)) {
      best = { staffId, start };
    }
  }

  if (best === null) {
    return null;
  }

  timelines.get(best.staffId)?.push({ start: best.start, end: best.start + durationMs + bufferMs });

  return best;
}

/**
 * The earliest instant at or after `earliestMs` where `durationMs` fits
 * inside one shift and touches no busy interval, or null.
 *
 * Busy intervals are fixed: the cursor jumps over them, so a walk-in can be
 * scheduled before an appointment or after it, but never through it.
 */
function earliestFit(
  shiftsInput: readonly ParsedInterval[],
  busyInput: readonly ParsedInterval[],
  earliestMs: number,
  durationMs: number,
  horizonMs: number,
): number | null {
  const shifts = mergeIntervals(shiftsInput);
  const busy = mergeIntervals(busyInput);

  for (const shift of shifts) {
    if (shift.end <= earliestMs) {
      continue;
    }

    let cursor = Math.max(earliestMs, shift.start);

    if (cursor + durationMs > horizonMs) {
      return null;
    }

    if (cursor + durationMs > shift.end) {
      continue;
    }

    for (const interval of busy) {
      if (interval.end <= cursor) {
        continue;
      }

      if (interval.start >= shift.end) {
        break;
      }

      if (interval.start > cursor) {
        if (cursor + durationMs <= interval.start && cursor + durationMs <= horizonMs) {
          return cursor;
        }

        cursor = Math.max(cursor, interval.end);
      } else if (interval.end > cursor) {
        cursor = interval.end;
      }

      if (cursor + durationMs > shift.end) {
        break;
      }
    }

    if (cursor + durationMs <= shift.end && cursor + durationMs <= horizonMs) {
      return cursor;
    }
  }

  return null;
}

function minutesBetween(nowMs: number, startMs: number): number {
  return Math.max(0, Math.ceil((startMs - nowMs) / MS_PER_MINUTE));
}

/** True for the statuses that still occupy a place in the queue. */
export function isActiveQueueStatus(status: WalkinStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

/**
 * The 1-based place among active entries, ordered by `joinedAt` then id.
 * `in_service` still counts as ahead (the customer is being served), while
 * `completed`, `cancelled` and `no_show` are skipped. Returns null for an
 * unknown or inactive entry, or malformed rows.
 */
export function queuePosition(entries: readonly QueueEntry[], entryId: string): number | null {
  const parsed = normalizeEntries(entries);
  if (parsed === null) {
    return null;
  }

  const index = parsed.findIndex((entry) => entry.id === entryId);
  return index === -1 ? null : index + 1;
}

/**
 * The id of the active entry immediately ahead of `entryId`, or null when the
 * entry is unknown, inactive or first. Uses the same ordering as
 * `queuePosition`, so A9's "exactly one ahead" identity cannot drift from the
 * displayed position.
 */
export function queueEntryAhead(
  entries: readonly QueueEntry[],
  entryId: string,
): string | null {
  const parsed = normalizeEntries(entries);
  if (parsed === null) {
    return null;
  }

  const index = parsed.findIndex((entry) => entry.id === entryId);

  return index <= 0 ? null : (parsed[index - 1]?.id ?? null);
}

export interface YouAreNextInput {
  entryId: string;
  entries: readonly QueueEntry[];
  /**
   * Staff who can take this entry at its projected start. The caller derives
   * this from the estimate (the projected barber is free in that gap).
   */
  availableStaffIds: readonly string[];
}

/**
 * A9 "You are next": the entry is waiting, exactly one active person is ahead
 * of it, and at least one eligible barber is free for its projected slot.
 */
export function isYouAreNext(input: YouAreNextInput): boolean {
  const parsed = normalizeEntries(input.entries);
  if (parsed === null) {
    return false;
  }

  const index = parsed.findIndex((entry) => entry.id === input.entryId);
  if (index === -1) {
    return false;
  }

  const entry = parsed[index];
  if (entry === undefined || entry.status !== "waiting") {
    return false;
  }

  if (index !== 1) {
    return false;
  }

  if (entry.staffId !== null) {
    return input.availableStaffIds.includes(entry.staffId);
  }

  return input.availableStaffIds.length > 0;
}

/**
 * A short, stable public ticket derived from the entry id. The id itself is
 * never put on the shop display; six hex characters are enough to recognise
 * your ticket and reveal nothing useful.
 */
export function queueTicket(entryId: string): string {
  const compact = entryId.replace(/-/g, "").toUpperCase();
  return compact.length >= 6 ? compact.slice(0, 6) : compact.padEnd(6, "0");
}
