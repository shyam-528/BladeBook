import { localDateKey } from "@/lib/domain/assignment";
import { decideDeposit, NO_DEPOSIT, type DepositDecision } from "@/lib/domain/policies";
import {
  cancelAppointment,
  confirmAppointment,
  createCustomer,
  expireHoldRow,
  findAppointmentById,
  findCustomerById,
  findCustomerByMobile,
  findStaffName,
  getBookingSettings,
  insertAuditLog,
  listAppointmentServices,
  listNoShowStartsAt,
  rescheduleAppointment,
  upsertConsent,
  type AppointmentRecord,
  type CustomerDetails,
} from "@/lib/data/booking";
import {
  alternativesFor,
  buildAvailability,
  type AvailabilityResponse,
} from "@/lib/server/availability";
import { loadBookingContext } from "@/lib/server/booking-context";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { verifyManageToken } from "@/lib/server/manage-token";
import { checkOtpCode, consumeOtpCode } from "@/lib/server/otp";
import { isUuid, normalizeIndianMobile, parseInstant } from "@/lib/server/validation";

/**
 * Confirmation, manage links, reschedule and cancel (Phase 3 T3/T4).
 *
 * Confirming is the only place a hold becomes a real booking. It re-checks
 * everything: the manage token hash, that the row is still held and not
 * expired (otherwise 409 with alternatives), and the mobile OTP. The database
 * does the final serialisation: `confirmAppointment` only updates a row that
 * is still `held` with a live expiry, so two concurrent confirms cannot both
 * win. A retry of an already-confirmed booking returns the same details
 * without checking or consuming a second OTP.
 *
 * Reschedule and cancel are authenticated by the manage token alone (no OTP):
 * the token is compared in constant time against the stored hash. The database
 * exclusion constraint decides reschedule races; the status filter makes a
 * double cancel harmless.
 */

const MAX_TOKEN_LENGTH = 200;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

export interface ConfirmConsent {
  bookingMessages: boolean;
  marketingMessages?: boolean;
}

export interface ConfirmBookingRequest {
  holdId: string;
  manageToken: string;
  mobile: string;
  otpCode: string;
  fullName?: string;
  consent: ConfirmConsent;
}

export interface BookingServiceLine {
  name: string;
  pricePaise: number;
  durationMinutes: number;
  quantity: number;
}

export interface BookingDetails {
  id: string;
  status: string;
  startsAt: string;
  blockedUntil: string;
  holdExpiresAt: string | null;
  staffId: string;
  staffName: string | null;
  pricePaise: number;
  durationMinutes: number;
  services: BookingServiceLine[];
  customer: { fullName: string; mobile: string };
  /** A8: true when the no-show policy requires a deposit before this visit. */
  depositRequired: boolean;
  /** Deposit amount in paise when required, 0 otherwise. */
  depositPaise: number;
  /** Returned by confirm only; GET is already authenticated by the token. */
  manageToken?: string;
}

export async function confirmBooking(
  request: ConfirmBookingRequest,
  now: Date = new Date(),
): Promise<ServiceResult<BookingDetails>> {
  if (!isUuid(request.holdId)) {
    return validationError("The hold id must be a uuid.");
  }

  if (request.manageToken.length === 0 || request.manageToken.length > MAX_TOKEN_LENGTH) {
    return unauthorized();
  }

  const mobile = normalizeIndianMobile(request.mobile);

  if (mobile === null) {
    return validationError("Enter a valid Indian mobile number.");
  }

  const loaded = await findAppointmentById(request.holdId);

  if (loaded.status === "error") {
    return internalError();
  }

  if (
    loaded.data === null ||
    !verifyManageToken(request.manageToken, loaded.data.manageTokenHash)
  ) {
    return holdNotFound();
  }

  const appointment = loaded.data;

  // Idempotent retry: the booking already exists, so return it unchanged.
  // No OTP is checked or consumed twice.
  if (appointment.status === "confirmed") {
    return managedDetails(appointment, request.manageToken, undefined, now);
  }

  if (appointment.status !== "held") {
    return notConfirmable();
  }

  const expiresMs =
    appointment.holdExpiresAt === null ? NaN : Date.parse(appointment.holdExpiresAt);

  if (Number.isNaN(expiresMs) || expiresMs <= now.getTime()) {
    await expireHoldRow(appointment.id);
    return holdExpired(appointment, now);
  }

  const otp = await checkOtpCode(mobile, request.otpCode, now);

  if (otp.status === "error") {
    return otp;
  }

  const customer = await findOrCreateCustomer(mobile, request.fullName);

  if (customer.status === "error") {
    return customer;
  }

  const nowIso = now.toISOString();
  const bookingConsent = await upsertConsent({
    customerId: customer.data.id,
    type: "booking_messages",
    granted: request.consent.bookingMessages,
    source: "booking",
    nowIso,
  });

  if (bookingConsent.status === "error") {
    return internalError();
  }

  if (request.consent.marketingMessages !== undefined) {
    const marketingConsent = await upsertConsent({
      customerId: customer.data.id,
      type: "marketing_messages",
      granted: request.consent.marketingMessages,
      source: "booking",
      nowIso,
    });

    if (marketingConsent.status === "error") {
      return internalError();
    }
  }

  const confirmed = await confirmAppointment(appointment.id, customer.data.id, nowIso);

  if (confirmed.status === "error") {
    return internalError();
  }

  if (!confirmed.data) {
    // Another request changed the row first. If it confirmed the booking,
    // this is the same retry: report success. Otherwise the hold is gone.
    const again = await findAppointmentById(appointment.id);

    if (again.status === "ok" && again.data?.status === "confirmed") {
      // Fall through to consume; the code may already be used by the winner.
    } else if (again.status === "ok" && again.data?.status === "held") {
      await expireHoldRow(appointment.id);
      return holdExpired(again.data, now);
    } else {
      return notConfirmable();
    }
  }

  // Consumed after the booking exists. If a concurrent request consumed it
  // first, the booking is still confirmed and this returns false harmlessly.
  await consumeOtpCode(otp.data.otpId, otp.data.maxAttempts, now);

  const latest = await findAppointmentById(appointment.id);
  const confirmedRow = latest.status === "ok" && latest.data !== null ? latest.data : appointment;

  return managedDetails(confirmedRow, request.manageToken, customer.data, now);
}

/** GET /api/v1/bookings/[id]: own booking only, proven by the manage token. */
export async function getBooking(
  id: string,
  manageToken: string,
  now: Date = new Date(),
): Promise<ServiceResult<BookingDetails>> {
  if (!isUuid(id)) {
    return validationError("The booking id must be a uuid.");
  }

  if (manageToken.length === 0 || manageToken.length > MAX_TOKEN_LENGTH) {
    return unauthorized();
  }

  const appointment = await findAppointmentById(id);

  if (appointment.status === "error") {
    return internalError();
  }

  if (
    appointment.data === null ||
    !verifyManageToken(manageToken, appointment.data.manageTokenHash)
  ) {
    return bookingNotFound();
  }

  return detailsFor(appointment.data, undefined, now);
}

// ---------------------------------------------------------------------------
// Reschedule and cancel (Phase 3 T4)
// ---------------------------------------------------------------------------

export interface RescheduleBookingRequest {
  startsAt: string;
  staffId?: string;
}

export interface RescheduleResponse extends BookingDetails {
  /** The start the booking had before this change. */
  previousStartsAt: string;
}

/**
 * POST /api/v1/bookings/[id]/reschedule, authenticated by the manage token.
 *
 * Duration, buffer and price are recomputed from the appointment's service
 * snapshots, never from the request. The new slot is validated against the
 * slot engine with this appointment excluded from the busy intervals; the
 * exclusion constraint still guards the final race (409 with alternatives).
 * Free until `free_cancel_hours` before the start; a retry with the same
 * target time is a success without side effects.
 */
export async function rescheduleBooking(
  id: string,
  manageToken: string,
  request: RescheduleBookingRequest,
  now: Date = new Date(),
): Promise<ServiceResult<RescheduleResponse>> {
  if (!isUuid(id)) {
    return validationError("The booking id must be a uuid.");
  }

  if (manageToken.length === 0 || manageToken.length > MAX_TOKEN_LENGTH) {
    return unauthorized();
  }

  const startsAtMs = parseInstant(request.startsAt);

  if (startsAtMs === null) {
    return validationError("startsAt must be an ISO instant with an offset.");
  }

  const loaded = await findAppointmentById(id);

  if (loaded.status === "error") {
    return internalError();
  }

  if (loaded.data === null || !verifyManageToken(manageToken, loaded.data.manageTokenHash)) {
    return bookingNotFound();
  }

  const appointment = loaded.data;

  if (appointment.status !== "confirmed") {
    return notReschedulable();
  }

  // Idempotent retry: already at the target time (and barber).
  if (
    Date.parse(appointment.startsAt) === startsAtMs &&
    (request.staffId === undefined || request.staffId === appointment.staffId)
  ) {
    const details = await detailsFor(appointment, undefined, now);

    if (details.status === "error") {
      return details;
    }

    return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
  }

  const services = await listAppointmentServices(appointment.id);

  if (services.status === "error") {
    return internalError();
  }

  const lines = services.data;
  const serviceIds = [...new Set(lines.map((line) => line.serviceId))];
  const primaryServiceId = serviceIds[0];

  if (primaryServiceId === undefined) {
    // Every real booking has its service snapshot; without one nothing can be
    // recomputed or validated, so fail instead of guessing.
    return internalError();
  }

  const durationMinutes = lines.reduce(
    (sum, line) => sum + line.durationMinutes * line.quantity,
    0,
  );
  const pricePaise = lines.reduce((sum, line) => sum + line.pricePaise * line.quantity, 0);

  const targetStart = new Date(startsAtMs);
  const context = await loadBookingContext(
    primaryServiceId,
    new Date(startsAtMs - 2 * DAY_MS),
    new Date(startsAtMs + 2 * DAY_MS),
    { excludeAppointmentId: appointment.id },
  );

  if (context.status === "error") {
    return context;
  }

  const settings = context.data.settings;
  const deadlineMs = Date.parse(appointment.startsAt) - settings.freeCancelHours * HOUR_MS;

  if (now.getTime() > deadlineMs) {
    return {
      status: "error",
      error: serviceError(
        "RESCHEDULE_WINDOW_CLOSED",
        "This booking can no longer be rescheduled online. Call the shop.",
        409,
        { freeUntil: new Date(deadlineMs).toISOString() },
      ),
    };
  }

  const targetStaffId = request.staffId ?? appointment.staffId;
  const localDate = localDateKey(targetStart, settings.timeZone);

  if (localDate === null) {
    return internalError();
  }

  const availability = buildAvailability(
    context.data,
    { service: primaryServiceId, from: localDate, to: localDate, staffId: targetStaffId },
    now,
    { durationMinutes, requiredServiceIds: serviceIds },
  );

  if (availability.status === "error") {
    return availability;
  }

  const barber = availability.data.barbers[0];
  const isFree = barber?.slots.some((slot) => Date.parse(slot) === startsAtMs) ?? false;

  if (!isFree) {
    return slotTaken(availability.data, targetStaffId, targetStart);
  }

  const blockedUntil = new Date(
    startsAtMs + (durationMinutes + settings.cleanupBufferMinutes) * MINUTE_MS,
  );

  const updated = await rescheduleAppointment({
    id: appointment.id,
    startsAt: targetStart.toISOString(),
    blockedUntil: blockedUntil.toISOString(),
    staffId: targetStaffId,
    durationMinutes,
    pricePaise,
  });

  if (updated.status === "error") {
    return internalError();
  }

  if (updated.data === "conflict") {
    return slotTaken(availability.data, targetStaffId, targetStart);
  }

  if (updated.data === "not_found") {
    // Lost a race with another change. A concurrent retry that moved it to
    // the same target is still a success; anything else is not.
    const again = await findAppointmentById(appointment.id);

    if (again.status === "error") {
      return internalError();
    }

    if (again.data === null) {
      return bookingNotFound();
    }

    if (again.data.status !== "confirmed") {
      return notReschedulable();
    }

    if (Date.parse(again.data.startsAt) !== startsAtMs || again.data.staffId !== targetStaffId) {
      return slotTaken(availability.data, targetStaffId, targetStart);
    }

    // The same move already happened: return it without a second audit row.
    const details = await detailsFor(again.data, undefined, now);

    if (details.status === "error") {
      return details;
    }

    return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
  }

  await insertAuditLog({
    action: "booking.reschedule",
    entityTable: "appointments",
    entityId: appointment.id,
    actorRole: "customer_manage_token",
    before: {
      startsAt: appointment.startsAt,
      staffId: appointment.staffId,
      durationMinutes: appointment.durationMinutes,
      pricePaise: appointment.pricePaise,
    },
    after: {
      startsAt: targetStart.toISOString(),
      staffId: targetStaffId,
      durationMinutes,
      pricePaise,
    },
  });

  const latest = await findAppointmentById(appointment.id);
  // If the re-read fails, report what the successful update wrote instead of
  // the old time.
  const row: AppointmentRecord =
    latest.status === "ok" && latest.data !== null
      ? latest.data
      : {
          ...appointment,
          startsAt: targetStart.toISOString(),
          blockedUntil: blockedUntil.toISOString(),
          staffId: targetStaffId,
          durationMinutes,
          pricePaise,
        };
  const details = await detailsFor(row, undefined, now);

  if (details.status === "error") {
    return details;
  }

  return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
}

export interface CancelBookingRequest {
  reason?: string;
}

export interface CancelBookingResponse {
  id: string;
  status: "cancelled";
  startsAt: string;
  /** True when the free window had passed: the refund decision is Phase 4. */
  late: boolean;
  /** When free cancellation ended for this booking. */
  freeCancellationUntil: string;
}

/**
 * POST /api/v1/bookings/[id]/cancel, authenticated by the manage token.
 *
 * Allowed any time before the start. Inside the free window it is a normal
 * cancel; after it, the booking is still cancelled but flagged `late` - no
 * refund is decided here (Phase 4). Cancelling twice is a success, never a
 * second transition error.
 */
export async function cancelBooking(
  id: string,
  manageToken: string,
  request: CancelBookingRequest = {},
  now: Date = new Date(),
): Promise<ServiceResult<CancelBookingResponse>> {
  if (!isUuid(id)) {
    return validationError("The booking id must be a uuid.");
  }

  if (manageToken.length === 0 || manageToken.length > MAX_TOKEN_LENGTH) {
    return unauthorized();
  }

  const loaded = await findAppointmentById(id);

  if (loaded.status === "error") {
    return internalError();
  }

  if (loaded.data === null || !verifyManageToken(manageToken, loaded.data.manageTokenHash)) {
    return bookingNotFound();
  }

  const appointment = loaded.data;
  const settings = await getBookingSettings();

  if (settings.status === "error") {
    return bookingUnavailable();
  }

  const startsAtMs = Date.parse(appointment.startsAt);
  const deadlineMs = startsAtMs - settings.data.freeCancelHours * HOUR_MS;
  const freeCancellationUntil = new Date(deadlineMs).toISOString();

  // Idempotent: already cancelled is a success. `late` is derived from when it
  // was actually cancelled, so a retry does not change the answer.
  if (appointment.status === "cancelled") {
    return {
      status: "ok",
      data: {
        id: appointment.id,
        status: "cancelled",
        startsAt: appointment.startsAt,
        late: wasLate(appointment.cancelledAt, deadlineMs),
        freeCancellationUntil,
      },
    };
  }

  if (appointment.status !== "confirmed") {
    return notCancellable();
  }

  if (now.getTime() >= startsAtMs) {
    return {
      status: "error",
      error: serviceError(
        "CANCEL_WINDOW_CLOSED",
        "This booking can no longer be cancelled online. Call the shop.",
        409,
        { startsAt: appointment.startsAt },
      ),
    };
  }

  const late = now.getTime() > deadlineMs;
  const reason = request.reason ?? (late ? "customer_cancelled_late" : "customer_cancelled");
  const cancelled = await cancelAppointment({
    id: appointment.id,
    nowIso: now.toISOString(),
    cancelReason: reason,
  });

  if (cancelled.status === "error") {
    return internalError();
  }

  if (!cancelled.data) {
    // Lost a race. Report what is true now instead of a transition error.
    const again = await findAppointmentById(appointment.id);

    if (again.status === "error") {
      return internalError();
    }

    if (again.data === null) {
      return bookingNotFound();
    }

    if (again.data.status === "cancelled") {
      return {
        status: "ok",
        data: {
          id: again.data.id,
          status: "cancelled",
          startsAt: again.data.startsAt,
          late: wasLate(again.data.cancelledAt, deadlineMs),
          freeCancellationUntil,
        },
      };
    }

    if (again.data.status !== "confirmed") {
      return notCancellable();
    }

    return internalError();
  }

  await insertAuditLog({
    action: "booking.cancel",
    entityTable: "appointments",
    entityId: appointment.id,
    actorRole: "customer_manage_token",
    before: { status: appointment.status, startsAt: appointment.startsAt },
    after: { status: "cancelled", late, reason },
  });

  return {
    status: "ok",
    data: {
      id: appointment.id,
      status: "cancelled",
      startsAt: appointment.startsAt,
      late,
      freeCancellationUntil,
    },
  };
}

function wasLate(cancelledAt: string | null, deadlineMs: number): boolean {
  if (cancelledAt === null) {
    return false;
  }

  const cancelledMs = Date.parse(cancelledAt);

  return Number.isFinite(cancelledMs) ? cancelledMs > deadlineMs : false;
}

/** 409 with fresh alternatives for a lost reschedule race. */
function slotTaken(
  availability: AvailabilityResponse,
  staffId: string,
  startsAt: Date,
): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("SLOT_TAKEN", "That time was just taken. Here are the latest times.", 409, {
      alternatives: alternativesFor(availability, staffId, startsAt),
    }),
  };
}

async function findOrCreateCustomer(
  mobile: string,
  fullName: string | undefined,
): Promise<ServiceResult<CustomerDetails>> {
  const existing = await findCustomerByMobile(mobile);

  if (existing.status === "error") {
    return internalError();
  }

  if (existing.data !== null) {
    return {
      status: "ok",
      data: { id: existing.data.id, fullName: existing.data.fullName, mobile },
    };
  }

  const name = fullName ?? "Customer";
  const created = await createCustomer({ fullName: name, mobile });

  if (created.status === "error") {
    return internalError();
  }

  return { status: "ok", data: { id: created.data, fullName: name, mobile } };
}

async function managedDetails(
  appointment: AppointmentRecord,
  manageToken: string,
  customer?: CustomerDetails,
  now: Date = new Date(),
): Promise<ServiceResult<BookingDetails>> {
  const details = await detailsFor(appointment, customer, now);

  if (details.status === "error") {
    return details;
  }

  return { status: "ok", data: { ...details.data, manageToken } };
}

async function detailsFor(
  appointment: AppointmentRecord,
  customer?: CustomerDetails,
  now: Date = new Date(),
): Promise<ServiceResult<BookingDetails>> {
  const personId = customer?.id ?? appointment.customerId;
  const [services, staffName, customerRow, deposit] = await Promise.all([
    listAppointmentServices(appointment.id),
    findStaffName(appointment.staffId),
    customer === undefined ? findCustomerById(appointment.customerId) : Promise.resolve(null),
    depositForCustomer(personId, now),
  ]);

  if (services.status === "error" || staffName.status === "error") {
    return internalError();
  }

  if (customer === undefined && (customerRow === null || customerRow.status === "error")) {
    return internalError();
  }

  const person =
    customer ?? (customerRow !== null && customerRow.status === "ok" ? customerRow.data : null);

  if (person === null) {
    return internalError();
  }

  return {
    status: "ok",
    data: {
      id: appointment.id,
      status: appointment.status,
      startsAt: appointment.startsAt,
      blockedUntil: appointment.blockedUntil,
      holdExpiresAt: appointment.holdExpiresAt,
      staffId: appointment.staffId,
      staffName: staffName.data,
      pricePaise: appointment.pricePaise,
      durationMinutes: appointment.durationMinutes,
      services: services.data.map((line) => ({
        name: line.serviceName,
        pricePaise: line.pricePaise,
        durationMinutes: line.durationMinutes,
        quantity: line.quantity,
      })),
      customer: { fullName: person.fullName, mobile: person.mobile },
      depositRequired: deposit.depositRequired,
      depositPaise: deposit.depositPaise,
    },
  };
}

/**
 * A8: the deposit decision for one customer. A data failure answers "no
 * deposit" - the policy is informational until Phase 4 charges it, and a
 * broken read must not block a booking.
 */
async function depositForCustomer(customerId: string, now: Date): Promise<DepositDecision> {
  const settings = await getBookingSettings();

  if (settings.status === "error") {
    return NO_DEPOSIT;
  }

  const windowMs = settings.data.depositNoShowWindowDays * DAY_MS;
  const sinceIso = new Date(now.getTime() - windowMs).toISOString();
  const noShows = await listNoShowStartsAt(customerId, sinceIso);

  if (noShows.status === "error") {
    return NO_DEPOSIT;
  }

  return decideDeposit(
    noShows.data,
    {
      depositAfterNoShows: settings.data.depositAfterNoShows,
      noShowWindowDays: settings.data.depositNoShowWindowDays,
      depositPaise: settings.data.depositPaise,
    },
    now,
  );
}

/** Fresh alternatives for a hold that can no longer be confirmed. */
async function alternativesForAppointment(
  appointment: AppointmentRecord,
  now: Date,
): Promise<{ startsAt: string; staffId: string }[]> {
  const services = await listAppointmentServices(appointment.id);

  if (services.status === "error") {
    return [];
  }

  const serviceId = services.data[0]?.serviceId;

  if (serviceId === undefined) {
    return [];
  }

  const startsAt = new Date(appointment.startsAt);
  const context = await loadBookingContext(
    serviceId,
    new Date(startsAt.getTime() - 2 * DAY_MS),
    new Date(startsAt.getTime() + 2 * DAY_MS),
  );

  if (context.status === "error") {
    return [];
  }

  const localDate = localDateKey(startsAt, context.data.settings.timeZone);

  if (localDate === null) {
    return [];
  }

  const availability = buildAvailability(
    context.data,
    { service: serviceId, from: localDate, to: localDate, staffId: appointment.staffId },
    now,
  );

  if (availability.status === "error") {
    return [];
  }

  return alternativesFor(availability.data, appointment.staffId, startsAt);
}

async function holdExpired(
  appointment: AppointmentRecord,
  now: Date,
): Promise<ServiceResult<BookingDetails>> {
  const alternatives = await alternativesForAppointment(appointment, now);

  return {
    status: "error",
    error: serviceError("HOLD_EXPIRED", "That hold has expired. Here are the latest times.", 409, {
      alternatives,
    }),
  };
}

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function unauthorized() {
  return {
    status: "error" as const,
    error: serviceError("UNAUTHORIZED", "A manage token is required.", 401),
  };
}

function holdNotFound() {
  return {
    status: "error" as const,
    error: serviceError("HOLD_NOT_FOUND", "This hold link is invalid or has expired.", 404),
  };
}

function bookingNotFound() {
  return {
    status: "error" as const,
    error: serviceError("BOOKING_NOT_FOUND", "This booking link is invalid.", 404),
  };
}

function notConfirmable() {
  return {
    status: "error" as const,
    error: serviceError("BOOKING_NOT_CONFIRMABLE", "This booking can no longer be confirmed.", 409),
  };
}

function notReschedulable() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_NOT_RESCHEDULABLE",
      "This booking can no longer be rescheduled online.",
      409,
    ),
  };
}

function notCancellable() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_NOT_CANCELLABLE",
      "This booking can no longer be cancelled online.",
      409,
    ),
  };
}

function bookingUnavailable() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Booking is unavailable right now. Please try again later.",
      503,
    ),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
