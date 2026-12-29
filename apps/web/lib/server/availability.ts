import { addDays } from "@/lib/datetime";
import {
  assignBarber,
  combineSlots,
  localDateKey,
  type BarberAvailability,
} from "@/lib/domain/assignment";
import { generateSlots, type Holiday, type TimeOff, type WorkingHours } from "@/lib/domain/slots";
import { loadBookingContext, type BookingContext } from "@/lib/server/booking-context";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { releaseExpiredHolds } from "@/lib/server/hold-expiry";

/**
 * Availability for one or more services over one day or a short date range.
 *
 * Everything is decided on the server from database rows: the service's
 * duration and price, staff skills, working hours, time off, holidays,
 * existing appointments and the editable settings. The client only says which
 * service, which dates and optionally which barber.
 */

export interface AvailabilityRequest {
  additionalServices?: string[];
  service: string;
  from: string;
  to: string;
  staffId?: string;
}

export interface AvailabilityServiceInfo {
  id: string;
  slug: string;
  name: string;
  pricePaise: number;
  durationMinutes: number;
  bufferMinutes: number;
}

export interface AvailabilityBarber {
  staffId: string;
  displayName: string;
  /** ISO instants (UTC), ascending. */
  slots: string[];
}

export interface AnyBarberSlot {
  startsAt: string;
  staffId: string;
}

export interface AvailabilityResponse {
  service: AvailabilityServiceInfo;
  from: string;
  to: string;
  timeZone: string;
  barbers: AvailabilityBarber[];
  anyBarber: AnyBarberSlot[];
}

/** One barber's generated slots before formatting. */
export interface BarberSlotSet {
  staffId: string;
  displayName: string;
  slots: Date[];
}

/** How many alternative starts a 409 offers. */
export const MAX_ALTERNATIVE_SLOTS = 5;

/**
 * The database range to read for a local date range: one day before and two
 * days after, enough for any UTC offset without knowing the zone yet.
 */
export function paddedRange(from: string, to: string): { start: Date; end: Date } {
  const start = new Date(`${from}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 2);

  return { start, end };
}

export async function getAvailability(
  request: AvailabilityRequest,
  now: Date = new Date(),
): Promise<ServiceResult<AvailabilityResponse>> {
  // A5: release holds that already expired, so an abandoned hold never hides
  // a slot. Best effort; the slot engine also ignores stale holds.
  await releaseExpiredHolds(now);

  const range = paddedRange(request.from, request.to);
  const context = await loadBookingContext(request.service, range.start, range.end, {
    additionalServices: request.additionalServices,
  });

  if (context.status === "error") {
    return context;
  }

  return buildAvailability(context.data, request, now);
}

export interface NextAvailability {
  service: AvailabilityServiceInfo;
  timeZone: string;
  eligibleStaffIds: string[];
  next: AnyBarberSlot | null;
}

/** A live preview needs no writes. The slot engine already ignores expired holds.
 * Load one set of rows, then stop generating days as soon as we find an opening. */
export async function getNextAvailability(
  request: AvailabilityRequest,
  now: Date,
): Promise<ServiceResult<NextAvailability>> {
  const range = paddedRange(request.from, request.to);
  const context = await loadBookingContext(request.service, range.start, range.end, {
    additionalServices: request.additionalServices,
  });
  if (context.status === "error") return context;
  for (let day = request.from; day <= request.to; day = addDays(day, 1)) {
    const result = buildAvailability(context.data, { ...request, from: day, to: day }, now);
    if (result.status === "error") return result;
    const { service, timeZone, barbers, anyBarber } = result.data;
    if (anyBarber.length || !barbers.length || day === request.to) {
      return {
        status: "ok",
        data: {
          service,
          timeZone,
          eligibleStaffIds: barbers.map((b) => b.staffId),
          next: anyBarber[0] ?? null,
        },
      };
    }
  }
  return { status: "error", error: serviceError("VALIDATION_ERROR", "Invalid date range.", 400) };
}

/**
 * Extra inputs for an appointment that is more than one catalogue service, or
 * that already exists (a reschedule). Omitted for a plain new booking.
 */
export interface AvailabilityOverrides {
  /** Total booked duration; defaults to the service's own duration. */
  durationMinutes?: number;
  /** Every service booked; the barber must perform all of them. */
  requiredServiceIds?: readonly string[];
}

/**
 * Pure-over-context availability: no I/O, so holds and reschedules reuse it for
 * the exact day of a requested slot without a second round of database reads.
 */
export function buildAvailability(
  context: BookingContext,
  request: AvailabilityRequest,
  now: Date,
  overrides: AvailabilityOverrides = {},
): ServiceResult<AvailabilityResponse> {
  const slotSets = computeBarberSlotSets(
    context,
    request.from,
    request.to,
    now,
    request.staffId,
    overrides,
  );

  if (slotSets.status === "error") {
    return slotSets;
  }

  const timeZone = context.settings.timeZone;
  const bookings = countBookingsByStaffDate(context, timeZone, now);
  const combined = anyBarberList(slotSets.data, bookings, timeZone);

  return {
    status: "ok",
    data: {
      service: {
        id: context.service.id,
        slug: context.service.slug,
        name: context.service.name,
        pricePaise: context.service.pricePaise,
        durationMinutes: overrides.durationMinutes ?? context.service.durationMinutes,
        bufferMinutes: context.settings.cleanupBufferMinutes,
      },
      from: request.from,
      to: request.to,
      timeZone,
      barbers: slotSets.data.map((barber) => ({
        staffId: barber.staffId,
        displayName: barber.displayName,
        slots: barber.slots.map((slot) => slot.toISOString()),
      })),
      anyBarber: combined.map((entry) => ({
        startsAt: entry.startsAt.toISOString(),
        staffId: entry.staffId,
      })),
    },
  };
}

/** Barbers who are bookable and perform every required service. */
function qualifiedStaff(
  context: BookingContext,
  staffId: string | undefined,
  requiredServiceIds: readonly string[],
) {
  return context.staff.filter(
    (member) =>
      requiredServiceIds.every((serviceId) =>
        context.staffServices.some(
          (skill) => skill.staffId === member.id && skill.serviceId === serviceId,
        ),
      ) &&
      (staffId === undefined || member.id === staffId),
  );
}

function computeBarberSlotSets(
  context: BookingContext,
  from: string,
  to: string,
  now: Date,
  staffId: string | undefined,
  overrides: AvailabilityOverrides,
): ServiceResult<BarberSlotSet[]> {
  const staff = qualifiedStaff(
    context,
    staffId,
    overrides.requiredServiceIds ??
      context.services?.map((line) => line.id) ?? [context.service.id],
  );

  if (staffId !== undefined && staff.length === 0) {
    return {
      status: "error",
      error: serviceError("STAFF_NOT_FOUND", "This barber cannot take that service.", 404),
    };
  }

  const holidays: Holiday[] = context.holidays.map((holiday) => ({
    date: holiday.date,
    isClosed: holiday.isClosed,
    opensAt: holiday.opensAt,
    closesAt: holiday.closesAt,
  }));
  const busy = activeBusy(context, now);

  const settings = {
    slotStepMinutes: context.settings.slotStepMinutes,
    minNoticeMinutes: context.settings.minNoticeMinutes,
    bookAheadDays: context.settings.bookAheadDays,
    cleanupBufferMinutes: context.settings.cleanupBufferMinutes,
    timeZone: context.settings.timeZone,
  };

  const durationMinutes = overrides.durationMinutes ?? context.service.durationMinutes;

  return {
    status: "ok",
    data: staff.map((member) => ({
      staffId: member.id,
      displayName: member.displayName,
      slots: generateSlots({
        from,
        to,
        workingHours: workingHoursFor(context, member.id),
        holidays,
        timeOff: timeOffFor(context, member.id),
        busy: busy
          .filter((row) => row.staffId === member.id)
          .map((row) => ({ startsAt: row.startsAt, endsAt: row.blockedUntil })),
        service: { durationMinutes },
        settings,
        now,
      }),
    })),
  };
}

/**
 * A barber's own active hours win; without any, they follow the shop-wide
 * hours (`staff_id` null). Time off and holidays still apply either way.
 */
function workingHoursFor(context: BookingContext, staffId: string): WorkingHours[] {
  const own = context.workingHours.filter((row) => row.staffId === staffId);
  const rows = own.length > 0 ? own : context.workingHours.filter((row) => row.staffId === null);

  return rows.map((row) => ({
    weekday: row.weekday as WorkingHours["weekday"],
    opensAt: row.opensAt,
    closesAt: row.closesAt,
  }));
}

function timeOffFor(context: BookingContext, staffId: string): TimeOff[] {
  return context.timeOff
    .filter((row) => row.staffId === staffId)
    .map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt }));
}

/**
 * Occupied intervals, dropping held rows whose hold expired: an abandoned
 * hold must not hide a slot. Held rows without an expiry are kept
 * (conservative: they still block the chair in the database).
 */
function activeBusy(context: BookingContext, now: Date) {
  const nowMs = now.getTime();

  return context.busy.filter((row) => {
    if (row.status !== "held" || row.holdExpiresAt === null) {
      return true;
    }

    const expiry = Date.parse(row.holdExpiresAt);

    // Compare instants, not strings: PostgREST returns "+00:00", not "Z".
    return Number.isNaN(expiry) ? true : expiry > nowMs;
  });
}

/** staffId -> local date -> active bookings that day. */
export function countBookingsByStaffDate(
  context: BookingContext,
  timeZone: string,
  now: Date,
): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>();

  for (const row of activeBusy(context, now)) {
    const dateKey = localDateKey(row.startsAt, timeZone);

    if (dateKey === null) {
      continue;
    }

    const byDate = counts.get(row.staffId) ?? new Map<string, number>();
    byDate.set(dateKey, (byDate.get(dateKey) ?? 0) + 1);
    counts.set(row.staffId, byDate);
  }

  return counts;
}

function bookingsFor(
  counts: Map<string, Map<string, number>>,
  staffId: string,
  dateKey: string | null,
): number {
  if (dateKey === null) {
    return 0;
  }

  return counts.get(staffId)?.get(dateKey) ?? 0;
}

/** The any-barber list: one assigned barber per distinct free start. */
function anyBarberList(
  slotSets: readonly BarberSlotSet[],
  counts: Map<string, Map<string, number>>,
  timeZone: string,
): { startsAt: Date; staffId: string }[] {
  const result: { startsAt: Date; staffId: string }[] = [];

  for (const startsAt of combineSlots(slotSets)) {
    const target = startsAt.getTime();
    const dateKey = localDateKey(startsAt, timeZone);
    const candidates: BarberAvailability[] = slotSets
      .filter((barber) => barber.slots.some((slot) => slot.getTime() === target))
      .map((barber) => ({
        staffId: barber.staffId,
        slots: barber.slots,
        bookingsThatDay: bookingsFor(counts, barber.staffId, dateKey),
      }));
    const staffId = assignBarber({ startsAt, barbers: candidates });

    if (staffId !== null) {
      result.push({ startsAt, staffId });
    }
  }

  return result;
}

/** The next starts after `after`, for a 409 response. */
export function alternativeSlots(
  entries: readonly { startsAt: string; staffId: string }[],
  after: Date,
  limit: number = MAX_ALTERNATIVE_SLOTS,
): { startsAt: string; staffId: string }[] {
  const afterMs = after.getTime();

  return entries
    .filter((entry) => Date.parse(entry.startsAt) > afterMs)
    .slice(0, limit)
    .map((entry) => ({ startsAt: entry.startsAt, staffId: entry.staffId }));
}

/**
 * Alternatives for a lost slot: the requested barber's next starts, or the
 * any-barber list when no barber was chosen. Shared by holds and confirm.
 */
export function alternativesFor(
  availability: AvailabilityResponse,
  staffId: string | undefined,
  startsAt: Date,
): { startsAt: string; staffId: string }[] {
  if (staffId !== undefined) {
    const barber = availability.barbers.find((entry) => entry.staffId === staffId);

    return barber
      ? alternativeSlots(
          barber.slots.map((slot) => ({ startsAt: slot, staffId: barber.staffId })),
          startsAt,
        )
      : [];
  }

  return alternativeSlots(availability.anyBarber, startsAt);
}
