import {
  isYouAreNext,
  queueEntryAhead,
  queuePosition,
  queueTicket,
  scheduleQueue,
  type QueueEntry,
  type QueueSchedule,
  type QueueStaff,
} from "@/lib/domain/queue";
import { localDateKey } from "@/lib/domain/assignment";
import { generateSlots, type Holiday, type WorkingHours } from "@/lib/domain/slots";
import {
  confirmAppointment,
  createCustomer,
  deleteAppointment,
  findAppointmentById,
  findCustomerByMobile,
  findPublishedService,
  getBookingSettings,
  insertAppointmentService,
  insertAuditLog,
  insertHold,
  listAppointmentServices,
  listBookableStaff,
  listBusyAppointments,
  listHolidays,
  listStaffServices,
  listTimeOff,
  listWorkingHours,
  upsertConsent,
  type AppointmentRecord,
  type BookingSettings,
  type BusyAppointmentRecord,
  type HolidayRecord,
  type ServiceRecord,
  type StaffRecord,
  type StaffServiceRecord,
  type TimeOffRecord,
  type WorkingHoursRecord,
} from "@/lib/data/booking";
import {
  claimWaitlistOffer,
  closeWaitlistOffer,
  expireStaleWaitlistOffers,
  findActiveQueueEntryByMobile,
  findActiveWaitlistEntry,
  findQueueEntry,
  findWaitlistEntry,
  insertQueueEntry,
  insertWaitlistEntry,
  listActiveQueueEntries,
  listWaitlistCandidates,
  markWaitlistOffered,
  type QueueEntryRecord,
  type WaitlistRecord,
} from "@/lib/data/queue";
import { BOOKING_UNAVAILABLE_MESSAGE, serviceError, type ServiceResult } from "@/lib/server/errors";
import { enqueueBookingConfirmation } from "@/lib/server/booking-automation";
import {
  enqueueQueueNext,
  enqueueWaitlistOffer,
} from "@/lib/server/operations-automation";
import {
  createManageToken,
  deriveManageToken,
  hashManageToken,
  verifyManageToken,
} from "@/lib/server/manage-token";
import { releaseExpiredHolds } from "@/lib/server/hold-expiry";
import { parseInstant } from "@/lib/server/validation";

/**
 * Walk-in queue and waitlist services (Phase 3 T5).
 *
 * The estimate is computed by the pure `scheduleQueue` engine from database
 * rows: real service durations, working hours, booked appointments, time off
 * and the current queue. Booked appointments are fixed obstacles, so a walk-in
 * is placed before or after them and never pushes one back (docs/SPEC.md §6).
 *
 * `now` is always passed in by the caller; this module never reads the clock.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface QueueContext {
  settings: BookingSettings;
  staff: StaffRecord[];
  staffServices: StaffServiceRecord[];
  workingHours: WorkingHoursRecord[];
  holidays: HolidayRecord[];
  timeOff: TimeOffRecord[];
  busy: BusyAppointmentRecord[];
  entries: QueueEntryRecord[];
  now: Date;
}

interface StaffTimelineInput {
  workingHours: WorkingHoursRecord[];
  holidays: HolidayRecord[];
  timeOff: TimeOffRecord[];
  settings: BookingSettings;
}

/** Loads the small, shared context once per request. */
export async function loadQueueContext(now: Date): Promise<ServiceResult<QueueContext>> {
  const fromIso = new Date(now.getTime() - HOUR_MS).toISOString();
  const toIso = new Date(now.getTime() + 25 * HOUR_MS).toISOString();

  const [settings, staff, staffServices, workingHours, holidays, timeOff, busy, entries] =
    await Promise.all([
      getBookingSettings(),
      listBookableStaff(),
      listStaffServices(),
      listWorkingHours(),
      listHolidays(),
      listTimeOff(fromIso, toIso),
      listBusyAppointments(fromIso, toIso),
      listActiveQueueEntries(),
    ]);

  if (
    settings.status === "error" ||
    staff.status === "error" ||
    staffServices.status === "error" ||
    workingHours.status === "error" ||
    holidays.status === "error" ||
    timeOff.status === "error" ||
    busy.status === "error" ||
    entries.status === "error"
  ) {
    return unavailable();
  }

  return {
    status: "ok",
    data: {
      settings: settings.data,
      staff: staff.data,
      staffServices: staffServices.data,
      workingHours: workingHours.data,
      holidays: holidays.data,
      timeOff: timeOff.data,
      busy: busy.data,
      entries: entries.data,
      now,
    },
  };
}

/** A barber's own active hours win; otherwise they follow the shop-wide rows. */
function workingHoursFor(context: StaffTimelineInput, staffId: string): WorkingHours[] {
  const own = context.workingHours.filter((row) => row.staffId === staffId);
  const rows = own.length > 0 ? own : context.workingHours.filter((row) => row.staffId === null);

  return rows.map((row) => ({
    weekday: row.weekday as WorkingHours["weekday"],
    opensAt: row.opensAt,
    closesAt: row.closesAt,
  }));
}

function holidayList(context: StaffTimelineInput): Holiday[] {
  return context.holidays.map((holiday) => ({
    date: holiday.date,
    isClosed: holiday.isClosed,
    opensAt: holiday.opensAt,
    closesAt: holiday.closesAt,
  }));
}

/**
 * Working windows for two local dates. `generateSlots` already resolves local
 * opening hours, holidays and time off into UTC instants; one-minute steps
 * turn its output into the contiguous shift windows the queue engine wants.
 * It is a pure call, so the queue has no second time-zone implementation.
 */
function shiftWindows(
  context: StaffTimelineInput,
  staffId: string,
  firstDate: string,
  lastDate: string,
): { startsAt: string; endsAt: string }[] {
  const now = new Date(Date.parse(`${firstDate}T00:00:00.000Z`) - 3 * DAY_MS);
  const slots = generateSlots({
    from: firstDate,
    to: lastDate,
    workingHours: workingHoursFor(context, staffId),
    holidays: holidayList(context),
    timeOff: context.timeOff
      .filter((row) => row.staffId === staffId)
      .map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })),
    busy: [],
    service: { durationMinutes: 1 },
    settings: {
      slotStepMinutes: 1,
      minNoticeMinutes: 0,
      // The proxy `now` is three days before the local date key treated as UTC,
      // so the look-ahead must clear two local days in every time zone.
      bookAheadDays: 7,
      cleanupBufferMinutes: 0,
      timeZone: context.settings.timeZone,
    },
    now,
  });

  const windows: { startsAt: string; endsAt: string }[] = [];
  let runStart: number | null = null;
  let previous: number | null = null;

  for (const slot of slots) {
    const time = slot.getTime();

    if (runStart === null || previous === null || time - previous > MINUTE_MS) {
      if (runStart !== null && previous !== null) {
        windows.push({
          startsAt: new Date(runStart).toISOString(),
          endsAt: new Date(previous + MINUTE_MS).toISOString(),
        });
      }
      runStart = time;
    }

    previous = time;
  }

  if (runStart !== null && previous !== null) {
    windows.push({
      startsAt: new Date(runStart).toISOString(),
      endsAt: new Date(previous + MINUTE_MS).toISOString(),
    });
  }

  return windows;
}

/**
 * Holds whose expiry already passed must not block a chair (A5). Held rows
 * without an expiry are kept: the database still treats them as occupying it.
 */
function activeBusy(context: QueueContext): BusyAppointmentRecord[] {
  const nowMs = context.now.getTime();

  return context.busy.filter((row) => {
    if (row.status !== "held" || row.holdExpiresAt === null) {
      return true;
    }

    const expiry = Date.parse(row.holdExpiresAt);

    return Number.isNaN(expiry) ? true : expiry > nowMs;
  });
}

function toQueueStaff(context: QueueContext): QueueStaff[] {
  const serviceIdsByStaff = new Map<string, string[]>();
  for (const skill of context.staffServices) {
    const ids = serviceIdsByStaff.get(skill.staffId) ?? [];
    ids.push(skill.serviceId);
    serviceIdsByStaff.set(skill.staffId, ids);
  }

  const today = localDateKey(context.now, context.settings.timeZone);
  const tomorrow = localDateKey(
    new Date(context.now.getTime() + DAY_MS),
    context.settings.timeZone,
  );

  if (today === null || tomorrow === null) {
    return [];
  }

  const busy = activeBusy(context);

  return context.staff.map((member) => ({
    staffId: member.id,
    shifts: shiftWindows(context, member.id, today, tomorrow),
    // Only this barber's appointments and time off occupy their chair. Passing
    // the whole shop's rows would make one booking block every barber.
    busy: [
      ...busy
        .filter((row) => row.staffId === member.id)
        .map((row) => ({ startsAt: row.startsAt, endsAt: row.blockedUntil })),
      ...context.timeOff
        .filter((row) => row.staffId === member.id)
        .map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })),
    ],
    serviceIds: serviceIdsByStaff.get(member.id) ?? [],
  }));
}

function toQueueEntries(context: QueueContext): QueueEntry[] {
  return context.entries.map((entry) => ({
    id: entry.id,
    status: entry.status,
    joinedAt: entry.joinedAt,
    service: {
      serviceId: entry.serviceId,
      durationMinutes: entry.durationMinutes,
      bufferMinutes: context.settings.cleanupBufferMinutes,
    },
    staffId: entry.staffId,
    startedAt: entry.startedAt,
  }));
}

function buildSchedule(
  context: QueueContext,
  newEntry?: { service: ServiceRecord; staffId: string | null },
): QueueSchedule | null {
  return scheduleQueue({
    now: context.now,
    staff: toQueueStaff(context),
    entries: toQueueEntries(context),
    ...(newEntry === undefined
      ? {}
      : {
          newEntry: {
            service: {
              serviceId: newEntry.service.id,
              durationMinutes: newEntry.service.durationMinutes,
              bufferMinutes: context.settings.cleanupBufferMinutes,
            },
            staffId: newEntry.staffId,
          },
        }),
    horizonMinutes: 24 * 60,
  });
}

export interface QueueEntryStatus {
  entryId: string;
  ticket: string;
  status: QueueEntryRecord["status"];
  position: number | null;
  estimatedWaitMinutes: number | null;
  youAreNext: boolean;
  joinedAt: string;
  serviceName: string;
  staffId: string | null;
}

export interface QueuePublicStatus {
  open: boolean;
  waitingCount: number;
  inServiceCount: number;
  /** Wait for a new walk-in of the requested service, or null when unknown. */
  estimatedWaitMinutes: number | null;
  nowServing: { ticket: string; staffName: string | null }[];
  nextTickets: string[];
  entry: QueueEntryStatus | null;
}

function staffName(staff: readonly StaffRecord[], staffId: string | null): string | null {
  if (staffId === null) {
    return null;
  }

  return staff.find((member) => member.id === staffId)?.displayName ?? null;
}

function entryStatus(
  context: QueueContext,
  schedule: QueueSchedule,
  entry: QueueEntryRecord,
  entries: readonly QueueEntry[],
): QueueEntryStatus {
  const position = queuePosition(entries, entry.id);
  const serving = schedule.serving.find((row) => row.entryId === entry.id);
  const projection = schedule.projected.find((row) => row.entryId === entry.id);
  const staffId = serving?.staffId ?? projection?.staffId ?? entry.staffId;
  const waitMinutes = entry.status === "in_service" ? 0 : (projection?.waitMinutes ?? null);

  const availableStaffIds =
    entry.status === "waiting" &&
    projection !== undefined &&
    projection.startsAt !== null &&
    staffId !== null
      ? [staffId]
      : [];

  return {
    entryId: entry.id,
    ticket: queueTicket(entry.id),
    status: entry.status,
    position,
    estimatedWaitMinutes: waitMinutes,
    youAreNext: isYouAreNext({
      entryId: entry.id,
      entries,
      availableStaffIds,
    }),
    joinedAt: entry.joinedAt,
    serviceName: entry.serviceName,
    staffId,
  };
}

/**
 * `GET /api/v1/queue`.
 *
 * Without an entry this is the public shop status. With an entry it also
 * returns that customer's position, and the access token is required: an id
 * alone must never reveal who is in the queue.
 */
export async function getQueueStatus(
  input: { entryId?: string; serviceRef?: string; accessToken?: string },
  now: Date,
): Promise<ServiceResult<QueuePublicStatus>> {
  const context = await loadQueueContext(now);

  if (context.status === "error") {
    return context;
  }

  let service: ServiceRecord | null = null;

  if (input.serviceRef !== undefined && input.serviceRef.length > 0) {
    const found = await findPublishedService(input.serviceRef);

    if (found.status === "error") {
      return unavailable();
    }

    service = found.data;
  }

  const schedule = buildSchedule(
    context.data,
    service === null ? undefined : { service, staffId: null },
  );

  if (schedule === null) {
    return unavailable();
  }

  const entries = toQueueEntries(context.data);
  const waiting = context.data.entries.filter(
    (entry) => entry.status === "waiting" || entry.status === "called",
  );
  const inService = context.data.entries.filter((entry) => entry.status === "in_service");

  let entry: QueueEntryStatus | null = null;

  if (input.entryId !== undefined) {
    if (input.accessToken === undefined || input.accessToken.length === 0) {
      return {
        status: "error",
        error: serviceError("UNAUTHORIZED", "A queue access token is required.", 401),
      };
    }

    const found = await findQueueEntry(input.entryId);

    if (found.status === "error") {
      return unavailable();
    }

    if (found.data === null || !verifyManageToken(input.accessToken, found.data.accessTokenHash)) {
      return {
        status: "error",
        error: serviceError("QUEUE_NOT_FOUND", "This queue entry was not found.", 404),
      };
    }

    entry = entryStatus(context.data, schedule, found.data, entries);
  }

  return {
    status: "ok",
    data: {
      open: schedule.open,
      waitingCount: waiting.length,
      inServiceCount: inService.length,
      estimatedWaitMinutes: schedule.next?.waitMinutes ?? null,
      nowServing: schedule.serving.map((row) => ({
        ticket: queueTicket(row.entryId),
        staffName: staffName(context.data.staff, row.staffId),
      })),
      nextTickets: schedule.projected.slice(0, 3).map((row) => queueTicket(row.entryId)),
      entry,
    },
  };
}

export interface QueueDisplayResponse {
  open: boolean;
  updatedAt: string;
  nowServing: { ticket: string; staffName: string | null }[];
  nextTickets: string[];
  estimatedWaitMinutes: number | null;
}

/**
 * `GET /api/v1/queue/display`: ticket numbers only. No name, mobile, service
 * note or price ever reaches the public screen (docs/UX-JOURNEYS.md §5.2).
 */
export async function getQueueDisplay(
  serviceRef: string | undefined,
  now: Date,
): Promise<ServiceResult<QueueDisplayResponse>> {
  const status = await getQueueStatus(serviceRef === undefined ? {} : { serviceRef }, now);

  if (status.status === "error") {
    return status;
  }

  return {
    status: "ok",
    data: {
      open: status.data.open,
      updatedAt: now.toISOString(),
      nowServing: status.data.nowServing,
      nextTickets: status.data.nextTickets,
      estimatedWaitMinutes: status.data.estimatedWaitMinutes,
    },
  };
}

export interface NextWalkinProjection {
  entryId: string;
  ticket: string;
  /** The barber the queue engine places this walk-in with, when one is free. */
  staffId: string | null;
  waitMinutes: number | null;
}

/**
 * The next waiting walk-in and the barber the queue engine would seat it with.
 * Used by the Today desk action "Call next": the projection is the same one
 * the public estimate shows, so calling someone never invents an assignment.
 * Returns null when nobody is waiting.
 */
export async function projectNextWalkin(
  now: Date,
): Promise<ServiceResult<NextWalkinProjection | null>> {
  const context = await loadQueueContext(now);

  if (context.status === "error") {
    return context;
  }

  const schedule = buildSchedule(context.data);

  if (schedule === null) {
    return unavailable();
  }

  const waiting = context.data.entries.find((entry) => entry.status === "waiting");

  if (waiting === undefined) {
    return { status: "ok", data: null };
  }

  const projection = schedule.projected.find((row) => row.entryId === waiting.id);

  return {
    status: "ok",
    data: {
      entryId: waiting.id,
      ticket: queueTicket(waiting.id),
      staffId: projection?.staffId ?? waiting.staffId,
      waitMinutes: projection?.waitMinutes ?? null,
    },
  };
}

export interface JoinQueueRequest {
  service: string;
  staffId?: string;
  mobile: string;
  name?: string;
  /**
   * Explicit booking-messages opt-in ticked on the join form. Only `true`
   * grants; false/absent grants nothing and never downgrades an existing
   * consent.
   */
  consentBookingMessages?: boolean;
}

export interface JoinQueueResponse {
  id: string;
  ticket: string;
  status: "waiting";
  position: number;
  estimatedWaitMinutes: number | null;
  youAreNext: boolean;
  joinedAt: string;
  serviceName: string;
  staffId: string | null;
  /** Shown once; only its SHA-256 digest is stored. */
  accessToken: string;
}

/** The barber list for one service: bookable and actually performs it. */
function qualifiedStaff(
  staff: readonly StaffRecord[],
  staffServices: readonly StaffServiceRecord[],
  serviceId: string,
  staffId: string | undefined,
): StaffRecord[] {
  return staff.filter(
    (member) =>
      (staffId === undefined || member.id === staffId) &&
      staffServices.some((skill) => skill.staffId === member.id && skill.serviceId === serviceId),
  );
}

function queueAlreadyJoined(existing: QueueEntryRecord): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "QUEUE_ALREADY_JOINED",
      "This mobile number already has a place in the queue.",
      409,
      {
        entryId: existing.id,
        ticket: queueTicket(existing.id),
        joinedAt: existing.joinedAt,
        position: null,
      },
    ),
  };
}

/**
 * Persists an explicit booking-messages opt-in from a queue/waitlist join.
 *
 * Only `true` writes: false/absent means no grant and - crucially - no
 * downgrade of a consent the customer granted earlier (booking flow or My
 * bookings preferences). Reuses `upsertConsent`, the same writer those flows
 * use, so the grant-timestamp semantics stay in one place: granting sets
 * `granted_at = now` and clears `revoked_at`. Returns false when a requested
 * grant could not be persisted, so the caller can fail closed instead of
 * silently dropping an explicit opt-in.
 */
async function grantBookingMessageConsent(input: {
  customerId: string;
  consentBookingMessages?: boolean;
  source: string;
  nowIso: string;
}): Promise<boolean> {
  if (input.consentBookingMessages !== true) {
    return true;
  }

  const saved = await upsertConsent({
    customerId: input.customerId,
    type: "booking_messages",
    granted: true,
    source: input.source,
    nowIso: input.nowIso,
  });

  return saved.status === "ok";
}

/**
 * `POST /api/v1/queue`.
 *
 * The canonical mobile is the idempotency signal: while an entry is active, a
 * second join returns 409 instead of creating a second place in line. The
 * partial unique indexes enforce the same rule against a concurrent request.
 */
export async function joinQueue(
  request: JoinQueueRequest,
  now: Date,
): Promise<ServiceResult<JoinQueueResponse>> {
  const service = await findPublishedService(request.service);

  if (service.status === "error") {
    return unavailable();
  }

  if (service.data === null) {
    return {
      status: "error",
      error: serviceError("SERVICE_NOT_FOUND", "This service is not available.", 404),
    };
  }

  const context = await loadQueueContext(now);

  if (context.status === "error") {
    return context;
  }

  if (
    request.staffId !== undefined &&
    qualifiedStaff(context.data.staff, context.data.staffServices, service.data.id, request.staffId)
      .length === 0
  ) {
    return {
      status: "error",
      error: serviceError("STAFF_NOT_FOUND", "This barber cannot take that service.", 404),
    };
  }

  const existing = await findActiveQueueEntryByMobile(request.mobile);

  if (existing.status === "error") {
    return unavailable();
  }

  if (existing.data !== null) {
    return queueAlreadyJoined(existing.data);
  }

  const schedule = buildSchedule(context.data, {
    service: service.data,
    staffId: request.staffId ?? null,
  });

  if (schedule === null) {
    return unavailable();
  }

  if (!schedule.open) {
    return {
      status: "error",
      error: serviceError("QUEUE_CLOSED", "The shop is closed right now.", 409),
    };
  }

  // An explicit opt-in needs a customer row to attach the consent to: a
  // walk-in guest otherwise has none, and A9 consent is read from that row
  // (scanQueueUpdates resolves it by mobile). False/absent creates nothing
  // and writes no consent, preserving the guest-only join exactly.
  if (request.consentBookingMessages === true) {
    const existingCustomer = await findCustomerByMobile(request.mobile);

    if (existingCustomer.status === "error") {
      return unavailable();
    }

    let consentCustomerId = existingCustomer.data?.id ?? null;

    if (consentCustomerId === null) {
      const created = await createCustomer({
        fullName: request.name ?? "Customer",
        mobile: request.mobile,
      });

      if (created.status === "error") {
        return unavailable();
      }

      consentCustomerId = created.data;
    }

    const granted = await grantBookingMessageConsent({
      customerId: consentCustomerId,
      consentBookingMessages: true,
      source: "queue",
      nowIso: now.toISOString(),
    });

    if (!granted) {
      return unavailable();
    }
  }

  const joinedAt = now.toISOString();
  const estimatedWaitMinutes = schedule.next?.waitMinutes ?? null;
  let accessToken = createManageToken();
  let inserted = await insertQueueEntry({
    guestName: request.name ?? null,
    guestMobile: request.mobile,
    serviceId: service.data.id,
    staffId: request.staffId ?? null,
    joinedAt,
    estimatedWaitMinutes,
    accessTokenHash: hashManageToken(accessToken),
  });

  if (inserted.status === "token_collision") {
    accessToken = createManageToken();
    inserted = await insertQueueEntry({
      guestName: request.name ?? null,
      guestMobile: request.mobile,
      serviceId: service.data.id,
      staffId: request.staffId ?? null,
      joinedAt,
      estimatedWaitMinutes,
      accessTokenHash: hashManageToken(accessToken),
    });
  }

  if (inserted.status === "duplicate") {
    const again = await findActiveQueueEntryByMobile(request.mobile);

    if (again.status === "error") {
      return unavailable();
    }

    return again.data === null ? unavailable() : queueAlreadyJoined(again.data);
  }

  if (inserted.status !== "ok") {
    return unavailable();
  }

  const entries: QueueEntry[] = [
    ...toQueueEntries(context.data),
    {
      id: inserted.id,
      status: "waiting",
      joinedAt,
      service: {
        serviceId: service.data.id,
        durationMinutes: service.data.durationMinutes,
        bufferMinutes: context.data.settings.cleanupBufferMinutes,
      },
      staffId: request.staffId ?? null,
    },
  ];

  return {
    status: "ok",
    data: {
      id: inserted.id,
      ticket: queueTicket(inserted.id),
      status: "waiting",
      position: schedule.serving.length + schedule.projected.length + 1,
      estimatedWaitMinutes,
      youAreNext: isYouAreNext({
        entryId: inserted.id,
        entries,
        availableStaffIds:
          schedule.next !== null && schedule.next.staffId.length > 0 ? [schedule.next.staffId] : [],
      }),
      joinedAt,
      serviceName: service.data.name,
      staffId: schedule.next?.staffId ?? request.staffId ?? null,
      accessToken,
    },
  };
}

export interface JoinWaitlistRequest {
  service: string;
  staffId?: string;
  mobile: string;
  name?: string;
  desiredFrom: string;
  desiredTo: string;
  /** Explicit booking-messages opt-in; only `true` grants (see joinQueue). */
  consentBookingMessages?: boolean;
}

function waitlistAlreadyJoined(existing: WaitlistRecord): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "WAITLIST_ALREADY_JOINED",
      "This mobile number is already on the waitlist for this service.",
      409,
      {
        waitlistId: existing.id,
        desiredFrom: existing.desiredFrom,
        desiredTo: existing.desiredTo,
      },
    ),
  };
}

export interface JoinWaitlistResponse {
  id: string;
  status: "waiting";
  serviceName: string;
  staffId: string | null;
  desiredFrom: string;
  desiredTo: string;
  /** Shown once; only its SHA-256 digest is stored. */
  claimToken: string;
}

/**
 * `POST /api/v1/waitlist`.
 *
 * A waiting customer is not a booking yet: nothing occupies a chair until the
 * A6 offer is made and claimed. The desired window is checked against the
 * book-ahead rule on the server.
 */
export async function joinWaitlist(
  request: JoinWaitlistRequest,
  now: Date,
): Promise<ServiceResult<JoinWaitlistResponse>> {
  const fromMs = parseInstant(request.desiredFrom);
  const toMs = parseInstant(request.desiredTo);

  if (fromMs === null || toMs === null || toMs <= fromMs) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "The desired window is not valid.", 400),
    };
  }

  const service = await findPublishedService(request.service);

  if (service.status === "error") {
    return unavailable();
  }

  if (service.data === null) {
    return {
      status: "error",
      error: serviceError("SERVICE_NOT_FOUND", "This service is not available.", 404),
    };
  }

  const [settings, staff, staffServices] = await Promise.all([
    getBookingSettings(),
    listBookableStaff(),
    listStaffServices(),
  ]);

  if (settings.status === "error" || staff.status === "error" || staffServices.status === "error") {
    return unavailable();
  }

  if (fromMs < now.getTime()) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "The desired window has already started.", 400),
    };
  }

  if (fromMs > now.getTime() + settings.data.bookAheadDays * DAY_MS) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "The desired window is too far ahead.", 400),
    };
  }

  if (
    request.staffId !== undefined &&
    qualifiedStaff(staff.data, staffServices.data, service.data.id, request.staffId).length === 0
  ) {
    return {
      status: "error",
      error: serviceError("STAFF_NOT_FOUND", "This barber cannot take that service.", 404),
    };
  }

  const existing = await findCustomerByMobile(request.mobile);

  if (existing.status === "error") {
    return unavailable();
  }

  let customerId: string;

  if (existing.data !== null) {
    customerId = existing.data.id;
  } else {
    // The schema requires a non-blank name. Until the customer gives one, the
    // canonical mobile is the only true value we have; it is never shown on
    // the public display.
    const created = await createCustomer({
      fullName: request.name ?? request.mobile,
      mobile: request.mobile,
    });

    if (created.status === "error") {
      return unavailable();
    }

    customerId = created.data;
  }

  // A stale offer is no longer active: sweep it first so it cannot block this
  // join (the partial unique index only covers waiting/offered rows).
  await expireStaleWaitlistOffers(now.toISOString());

  // One active place in line per customer and service: answer a repeat join
  // with the existing entry instead of creating a second one. The partial
  // unique index catches the same rule when two joins race.
  const active = await findActiveWaitlistEntry(customerId, service.data.id);

  if (active.status === "error") {
    return unavailable();
  }

  if (active.data !== null) {
    return waitlistAlreadyJoined(active.data);
  }

  // Explicit opt-in only (see grantBookingMessageConsent): the customer row
  // above (found or just created) carries the consent A6 later relies on.
  const granted = await grantBookingMessageConsent({
    customerId,
    consentBookingMessages: request.consentBookingMessages,
    source: "waitlist",
    nowIso: now.toISOString(),
  });

  if (!granted) {
    return unavailable();
  }

  let claimToken = createManageToken();
  let inserted = await insertWaitlistEntry({
    customerId,
    serviceId: service.data.id,
    staffId: request.staffId ?? null,
    desiredFrom: new Date(fromMs).toISOString(),
    desiredTo: new Date(toMs).toISOString(),
    claimTokenHash: hashManageToken(claimToken),
  });

  if (inserted.status === "token_collision") {
    claimToken = createManageToken();
    inserted = await insertWaitlistEntry({
      customerId,
      serviceId: service.data.id,
      staffId: request.staffId ?? null,
      desiredFrom: new Date(fromMs).toISOString(),
      desiredTo: new Date(toMs).toISOString(),
      claimTokenHash: hashManageToken(claimToken),
    });
  }

  if (inserted.status === "duplicate") {
    const again = await findActiveWaitlistEntry(customerId, service.data.id);

    if (again.status === "error") {
      return unavailable();
    }

    return again.data === null ? unavailable() : waitlistAlreadyJoined(again.data);
  }

  if (inserted.status !== "ok") {
    return unavailable();
  }

  return {
    status: "ok",
    data: {
      id: inserted.id,
      status: "waiting",
      serviceName: service.data.name,
      staffId: request.staffId ?? null,
      desiredFrom: new Date(fromMs).toISOString(),
      desiredTo: new Date(toMs).toISOString(),
      claimToken,
    },
  };
}

export interface ClaimWaitlistResponse {
  waitlistId: string;
  status: "claimed";
  appointment: {
    id: string;
    status: "confirmed";
    startsAt: string;
    staffId: string;
    pricePaise: number;
    services: { serviceName: string; durationMinutes: number }[];
  };
  /**
   * Always present: derived from the claim token, so a retry can hand back
   * the same manage link. The raw token is never stored.
   */
  manageToken: string;
}

/**
 * `POST /api/v1/waitlist/[id]/claim`.
 *
 * `offered -> claimed` is one conditional update with `status = 'offered'`
 * and an unexpired `offer_expires_at`, so two claims cannot both take the
 * offer. The offered hold is then confirmed, and the manage token hash is
 * written in the same statement as the confirmation (`confirmAppointment`),
 * so a confirmed booking always has its manage token.
 *
 * The claim is idempotent: a retry (lost response, a crash between the claim
 * and the confirmation) sees `claimed` and finishes or replays the same
 * booking, returning the same derived manage token instead of a 409.
 */
export async function claimWaitlist(
  id: string,
  claimToken: string,
  now: Date,
): Promise<ServiceResult<ClaimWaitlistResponse>> {
  const waitlist = await findWaitlistEntry(id);

  if (waitlist.status === "error") {
    return unavailable();
  }

  if (waitlist.data === null || !verifyManageToken(claimToken, waitlist.data.claimTokenHash)) {
    return waitlistNotFound();
  }

  const row = waitlist.data;

  // Already claimed (or a retry of a claim whose response was lost): finish
  // the confirmation if needed, otherwise replay the booking.
  if (row.status === "claimed") {
    return finishWaitlistClaim(row, claimToken, now);
  }

  if (row.status !== "offered" || row.offeredAppointmentId === null) {
    return waitlistNotClaimable();
  }

  if (row.offerExpiresAt === null || Date.parse(row.offerExpiresAt) <= now.getTime()) {
    await expireStaleWaitlistOffers(now.toISOString());
    return waitlistOfferExpired();
  }

  const claimed = await claimWaitlistOffer(row.id, now.toISOString());

  if (claimed.status === "error") {
    return unavailable();
  }

  if (!claimed.data) {
    // Lost the race. If another request claimed it, recover its result.
    const again = await findWaitlistEntry(row.id);

    if (again.status === "error") {
      return unavailable();
    }

    if (again.data !== null && again.data.status === "claimed") {
      return finishWaitlistClaim(again.data, claimToken, now);
    }

    return waitlistOfferExpired();
  }

  return finishWaitlistClaim(row, claimToken, now);
}

/**
 * Confirms the hold behind a claim and returns the booking. Safe to call more
 * than once: an already-confirmed appointment is replayed, and a hold that is
 * still live is confirmed again (the database update is the single winner).
 */
async function finishWaitlistClaim(
  row: WaitlistRecord,
  claimToken: string,
  now: Date,
): Promise<ServiceResult<ClaimWaitlistResponse>> {
  const appointmentId = row.offeredAppointmentId;

  if (appointmentId === null) {
    return waitlistNotClaimable();
  }

  const manageToken = deriveManageToken(claimToken, appointmentId);
  const hold = await findAppointmentById(appointmentId);

  if (hold.status === "error") {
    return unavailable();
  }

  if (hold.data === null) {
    return waitlistAlreadyClaimed({ appointmentId });
  }

  if (hold.data.status === "confirmed") {
    return claimSuccess(row.id, hold.data, manageToken, now);
  }

  if (hold.data.status !== "held") {
    await closeWaitlistOffer(row.id);
    return waitlistAlreadyClaimed({ appointmentId });
  }

  const expiresMs = hold.data.holdExpiresAt === null ? NaN : Date.parse(hold.data.holdExpiresAt);

  if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
    await closeWaitlistOffer(row.id);
    return waitlistOfferExpired();
  }

  const confirmed = await confirmAppointment(
    hold.data.id,
    row.customerId,
    now.toISOString(),
    hashManageToken(manageToken),
  );

  if (confirmed.status === "error") {
    return unavailable();
  }

  if (!confirmed.data) {
    // Another request changed the row first. If it confirmed the booking,
    // this is the same retry: report success with the same token.
    const again = await findAppointmentById(appointmentId);

    if (again.status === "error") {
      return unavailable();
    }

    if (again.data !== null && again.data.status === "confirmed") {
      return claimSuccess(row.id, again.data, manageToken, now);
    }

    await closeWaitlistOffer(row.id);
    return waitlistOfferExpired();
  }

  await insertAuditLog({
    action: "waitlist.claim",
    entityTable: "waitlist",
    entityId: row.id,
    actorRole: "customer_claim_token",
    before: { status: row.status, offerExpiresAt: row.offerExpiresAt },
    after: { status: "claimed", appointmentId },
  });

  return claimSuccess(row.id, { ...hold.data, status: "confirmed" }, manageToken, now);
}

/** The claimed booking, in the shape the claim endpoint returns. */
async function claimSuccess(
  waitlistId: string,
  appointment: AppointmentRecord,
  manageToken: string,
  now: Date,
): Promise<ServiceResult<ClaimWaitlistResponse>> {
  const services = await listAppointmentServices(appointment.id);
  const serviceRows =
    services.status === "ok"
      ? services.data.map((row) => ({
          serviceName: row.serviceName,
          durationMinutes: row.durationMinutes,
        }))
      : [];

  // A1: queued, never sent here; the dedupe key makes a replayed claim safe.
  await enqueueBookingConfirmation({
    appointmentId: appointment.id,
    customerId: appointment.customerId,
    manageToken,
    now,
  });

  return {
    status: "ok",
    data: {
      waitlistId,
      status: "claimed",
      appointment: {
        id: appointment.id,
        status: "confirmed",
        startsAt: appointment.startsAt,
        staffId: appointment.staffId,
        pricePaise: appointment.pricePaise,
        services: serviceRows,
      },
      manageToken,
    },
  };
}

function waitlistNotFound(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("WAITLIST_NOT_FOUND", "This waitlist entry was not found.", 404),
  };
}

function waitlistNotClaimable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("WAITLIST_NOT_CLAIMABLE", "There is no open offer to claim.", 409),
  };
}

function waitlistOfferExpired(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "WAITLIST_OFFER_EXPIRED",
      "This offer expired before it could be claimed.",
      410,
    ),
  };
}

function waitlistAlreadyClaimed(details?: unknown): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "WAITLIST_ALREADY_CLAIMED",
      "This offer has already been claimed.",
      409,
      details,
    ),
  };
}

/**
 * A6: after a cancel or reschedule frees a slot, offer it to the first waiting
 * customer whose service, barber preference and desired window match. The
 * offer is a normal 15-minute hold (`hold_expires_at`), so the appointment
 * exclusion constraint protects it from being double-booked.
 *
 * Best effort by design: a failed offer must never turn a successful cancel
 * into an error. The freed slot simply stays open.
 */
export async function offerFreedSlot(input: {
  appointmentId: string;
  freedStartsAt: string;
  freedStaffId: string;
  now: Date;
}): Promise<void> {
  try {
    const freedMs = Date.parse(input.freedStartsAt);

    if (!Number.isFinite(freedMs) || freedMs < input.now.getTime()) {
      return;
    }

    await expireStaleWaitlistOffers(input.now.toISOString());
    // An earlier offer may have expired without being cleaned up; its hold must
    // not stop this freed slot from being offered (A5 housekeeping).
    await releaseExpiredHolds(input.now);

    const [settings, services] = await Promise.all([
      getBookingSettings(),
      listAppointmentServices(input.appointmentId),
    ]);

    if (settings.status === "error" || services.status === "error") {
      return;
    }

    const holdExpiresAt = new Date(
      input.now.getTime() + settings.data.waitlistClaimMinutes * MINUTE_MS,
    ).toISOString();

    for (const service of services.data) {
      const candidates = await listWaitlistCandidates(
        service.serviceId,
        new Date(freedMs).toISOString(),
        input.freedStaffId,
      );

      if (candidates.status === "error") {
        continue;
      }

      for (const candidate of candidates.data) {
        const blockedUntil = new Date(
          freedMs + (service.durationMinutes + settings.data.cleanupBufferMinutes) * MINUTE_MS,
        ).toISOString();

        const hold = await insertHold({
          customerId: candidate.customerId,
          staffId: input.freedStaffId,
          startsAt: new Date(freedMs).toISOString(),
          blockedUntil,
          durationMinutes: service.durationMinutes,
          pricePaise: service.pricePaise,
          holdExpiresAt,
          manageTokenHash: hashManageToken(createManageToken()),
        });

        if (hold.status !== "ok") {
          continue;
        }

        const snapshot = await insertAppointmentService({
          appointmentId: hold.id,
          serviceId: service.serviceId,
          serviceName: service.serviceName,
          pricePaise: service.pricePaise,
          durationMinutes: service.durationMinutes,
        });

        if (snapshot.status === "error") {
          await deleteAppointment(hold.id);
          continue;
        }

        const offered = await markWaitlistOffered({
          id: candidate.id,
          appointmentId: hold.id,
          expiresAt: holdExpiresAt,
        });

        if (offered.status === "error" || !offered.data) {
          // Another free slot offered this customer first; release the hold.
          await deleteAppointment(hold.id);
          continue;
        }

        // A6 message: the hold and its expiry are the offer; the text tells the
        // customer what it is and how long they have. Best effort.
        await enqueueWaitlistOffer({
          waitlistId: candidate.id,
          customerId: candidate.customerId,
          offeredAppointmentId: hold.id,
          startsAt: new Date(freedMs).toISOString(),
          claimExpiresAt: holdExpiresAt,
          claimMinutes: settings.data.waitlistClaimMinutes,
          now: input.now,
        });

        return;
      }
    }
  } catch {
    // Best effort: never fail the cancel/reschedule because an offer did not
    // go out. The outbox in Phase 5 will retry messages, not slot offers.
  }
}

export interface QueueUpdateScanSummary {
  /** Waiting entries that satisfy the "exactly one person ahead" rule. */
  due: number;
  enqueued: number;
  duplicates: number;
  skipped: number;
  failed: number;
}

/**
 * A9: queues "you are next" for every waiting walk-in that has exactly one
 * active person ahead and an eligible barber free for its projected start.
 *
 * The condition is the same pure `isYouAreNext` the queue status endpoint
 * uses; the entry ahead comes from the same ordering as the displayed
 * position (lib/domain/queue.ts). The trigger is this scan - queue state
 * changes (service start/complete, cancel) are admin actions in Phase 6 and
 * will call the same scan - plus every scheduler pass.
 *
 * Dedupe: `a9_queue_next:<entry>:<ahead entry>` fires once per person ahead.
 *
 * A walk-in without a customer row has no stored consent basis; the message is
 * skipped (counted) rather than queued for the worker to drop.
 */
export async function scanQueueUpdates(now: Date): Promise<QueueUpdateScanSummary> {
  const summary: QueueUpdateScanSummary = {
    due: 0,
    enqueued: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };

  const context = await loadQueueContext(now);

  if (context.status === "error") {
    summary.failed += 1;
    return summary;
  }

  const schedule = buildSchedule(context.data);

  if (schedule === null) {
    summary.failed += 1;
    return summary;
  }

  const entries = toQueueEntries(context.data);

  for (const entry of context.data.entries) {
    if (entry.status !== "waiting") {
      continue;
    }

    const status = entryStatus(context.data, schedule, entry, entries);

    if (!status.youAreNext) {
      continue;
    }

    summary.due += 1;

    const aheadEntryId = queueEntryAhead(entries, entry.id);

    if (aheadEntryId === null) {
      summary.skipped += 1;
      continue;
    }

    let customerId = entry.customerId;

    if (customerId === null && entry.guestMobile !== null) {
      // The mobile is the queue identity; a returning customer already has a
      // row, and that row carries the consent the worker re-checks.
      const customer = await findCustomerByMobile(entry.guestMobile);

      if (customer.status === "error") {
        summary.failed += 1;
        continue;
      }

      customerId = customer.data?.id ?? null;
    }

    if (customerId === null) {
      summary.skipped += 1;
      continue;
    }

    const outcome = await enqueueQueueNext({
      entryId: entry.id,
      aheadEntryId,
      customerId,
      ticket: queueTicket(entry.id),
      position: status.position ?? 2,
      now,
    });

    switch (outcome) {
      case "enqueued":
        summary.enqueued += 1;
        break;
      case "duplicate":
        summary.duplicates += 1;
        break;
      case "skipped":
        summary.skipped += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
    }
  }

  return summary;
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("QUEUE_UNAVAILABLE", BOOKING_UNAVAILABLE_MESSAGE, 503),
  };
}
