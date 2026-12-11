/**
 * "Any barber" assignment (Phase 3).
 *
 * Pure and deterministic: no clock reads, no network and no database. The
 * caller passes each barber's already-generated free slots and that day's
 * active booking count, so every rule is unit-testable (docs/SPEC.md §4).
 *
 * Developer decision for Phase 3 (docs/PROGRESS.md): "any barber" picks the
 * barber with the earliest free slot; ties go to the barber with the fewest
 * bookings that day. A final staff-id tiebreak keeps the result stable across
 * processes and requests.
 *
 * "Earliest free slot" is the earliest start in the barber's day list. A
 * barber only takes part in an assignment for a requested slot when that slot
 * is in their list, so the earliest free slot is at or before the requested
 * one.
 */

/** One barber's day, ready for assignment. */
export interface BarberAvailability {
  staffId: string;
  /** Free slot start instants (generateSlots output). Need not be sorted. */
  slots: readonly Date[];
  /** Active bookings that local day: held (not expired), confirmed, checked in, in service. */
  bookingsThatDay: number;
}

export interface AssignmentInput {
  /** The slot the customer asked to hold. */
  startsAt: Date;
  barbers: readonly BarberAvailability[];
}

/** The barber to hold the requested slot for, or null when nobody is free. */
export function assignBarber({ startsAt, barbers }: AssignmentInput): string | null {
  const target = startsAt.getTime();

  if (!Number.isFinite(target)) {
    return null;
  }

  let best: BarberAvailability | null = null;

  for (const barber of barbers) {
    if (!barber.slots.some((slot) => slot.getTime() === target)) {
      continue;
    }

    if (best === null || compareBarbers(barber, best) < 0) {
      best = barber;
    }
  }

  return best?.staffId ?? null;
}

function compareBarbers(a: BarberAvailability, b: BarberAvailability): number {
  const earliest = earliestSlot(a) - earliestSlot(b);

  if (earliest !== 0) {
    return earliest;
  }

  if (a.bookingsThatDay !== b.bookingsThatDay) {
    return a.bookingsThatDay - b.bookingsThatDay;
  }

  // Plain code-unit comparison: localeCompare would depend on the runtime locale.
  if (a.staffId < b.staffId) {
    return -1;
  }

  return a.staffId > b.staffId ? 1 : 0;
}

function earliestSlot(barber: BarberAvailability): number {
  let earliest = Number.POSITIVE_INFINITY;

  for (const slot of barber.slots) {
    const time = slot.getTime();
    if (time < earliest) {
      earliest = time;
    }
  }

  return earliest;
}

/** Anything that carries free slots, for example a full BarberAvailability. */
export interface SlotList {
  slots: readonly Date[];
}

/** The any-barber list: every distinct free start, ascending. */
export function combineSlots(barbers: readonly SlotList[]): Date[] {
  const seen = new Set<number>();

  for (const barber of barbers) {
    for (const slot of barber.slots) {
      const time = slot.getTime();
      if (Number.isFinite(time)) {
        seen.add(time);
      }
    }
  }

  return [...seen].sort((a, b) => a - b).map((time) => new Date(time));
}

const dateKeyFormatters = new Map<string, Intl.DateTimeFormat | null>();

function dateKeyFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = dateKeyFormatters.get(timeZone);

  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.DateTimeFormat | null = null;

  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    // Invalid IANA zone name.
    formatter = null;
  }

  dateKeyFormatters.set(timeZone, formatter);

  return formatter;
}

/**
 * The local calendar date of an instant as `YYYY-MM-DD` in the shop time zone,
 * or null for an invalid instant or zone. Used to count "bookings that day"
 * and to find the local day of a requested hold.
 */
export function localDateKey(instant: Date | string, timeZone: string): string | null {
  const date = instant instanceof Date ? instant : new Date(instant);

  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  const formatter = dateKeyFormatter(timeZone);

  if (!formatter) {
    return null;
  }

  let year: string | undefined;
  let month: string | undefined;
  let day: string | undefined;

  for (const part of formatter.formatToParts(date)) {
    switch (part.type) {
      case "year":
        year = part.value;
        break;
      case "month":
        month = part.value;
        break;
      case "day":
        day = part.value;
        break;
      default:
        break;
    }
  }

  if (year === undefined || month === undefined || day === undefined) {
    return null;
  }

  return `${year.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}
