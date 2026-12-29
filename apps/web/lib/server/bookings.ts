import type { AdminStaffIdentity } from "@/lib/admin/access";
import { can } from "@/lib/admin/permissions";
import { dayWindow } from "@/lib/admin/today";
import { localDateKey } from "@/lib/domain/assignment";
import { countUpcomingBookings } from "@/lib/domain/policies";
import {
  cancelAppointmentWithChangeNotices,
  confirmAppointmentWithConfirmation,
  createCustomer,
  expireHoldRow,
  findAppointmentById,
  findCustomerById,
  findCustomerByMobile,
  findStaffName,
  getBookingSettings,
  insertAuditLog,
  listAppointmentServices,
  listUpcomingAppointments,
  rescheduleAppointmentWithChangeNotices,
  upsertConsent,
  type AppointmentRecord,
  type BookingSettings,
  type CustomerDetails,
  type DeskChange,
} from "@/lib/data/booking";
import { alternativesForAppointment } from "@/lib/server/appointment-alternatives";
import {
  enqueueBookingChangeNotice,
  enqueueBookingConfirmation,
} from "@/lib/server/booking-automation";
import {
  alternativesFor,
  buildAvailability,
  type AvailabilityResponse,
} from "@/lib/server/availability";
import { loadBookingContext } from "@/lib/server/booking-context";
import { depositForCustomer } from "@/lib/server/deposit";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { verifyManageToken } from "@/lib/server/manage-token";
import { checkOtpCode, consumeOtpCode } from "@/lib/server/otp";
import {
  refundForCancellation,
  resumePaymentForAppointment,
  startPaymentForHeldAppointment,
  type CancellationRefundSummary,
  type PaymentSummary,
} from "@/lib/server/payments";
import { offerFreedSlot } from "@/lib/server/queue";
import { applyCouponToBooking, redeemCouponAfterConfirm } from "@/lib/server/coupons";
import { absoluteUrl } from "@/lib/seo";
import { requireSession } from "@/lib/server/session";
import { isUuid, normalizeIndianMobile, parseInstant } from "@/lib/server/validation";

/**
 * Confirmation, manage links, reschedule and cancel (Phase 3 T3/T4).
 *
 * Confirming is the only place a hold becomes a real booking. It re-checks
 * everything: the manage token hash, that the row is still held and not
 * expired (otherwise 409 with alternatives), and the mobile OTP. The database
 * does the final serialisation: the confirm RPC only updates a row that is
 * still `held` with a live expiry, so two concurrent confirms cannot both
 * win - and it writes the A1 confirmation row in the same transaction, so a
 * booking is never confirmed without its message (or rolled back by a failed
 * one). Cancel and reschedule are transactional the same way (A4 notices
 * included; migration 20261219090000). A retry of an already-confirmed
 * booking returns the same details without checking or consuming a second OTP.
 *
 * Reschedule and cancel share rules across the front desk, per-booking
 * manage links and signed-in customer sessions. The manage token is compared in constant time
 * against the stored hash; the session is resolved by `requireSession` and the
 * appointment must belong to that customer (anything else is the same 404 as an
 * unknown id). The database exclusion constraint decides reschedule races; the
 * status filter makes a double cancel harmless.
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
  /** Optional coupon typed on the confirm step; validated on the server. */
  couponCode?: string;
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
  /** Discount already applied to pricePaise (0 without a coupon). */
  discountPaise: number;
  couponCode: string | null;
  durationMinutes: number;
  services: BookingServiceLine[];
  customer: { fullName: string; mobile: string };
  /** A8: true when the no-show policy requires a deposit before this visit. */
  depositRequired: boolean;
  /** Deposit amount in paise when required, 0 otherwise. */
  depositPaise: number;
  /**
   * Present when a payment is due before the booking is confirmed (A8 deposit
   * or the prepay policy). The appointment then stays `held` until the
   * signature-verified webhook confirms the payment; the browser only gets the
   * provider's hosted link.
   */
  payment?: PaymentSummary;
  /** Returned by confirm only; GET is already authenticated by the token. */
  manageToken?: string;
}

/** Recheck current catalogue rows and the entire chair interval before a new
 * confirmation or payment. The notice cutoff was satisfied when we held it. */
async function verifyHeldSelection(
  appointment: AppointmentRecord,
  now: Date,
): Promise<ServiceResult<true>> {
  const snapshots = await listAppointmentServices(appointment.id);
  if (snapshots.status === "error") return internalError();
  const [primary, ...rest] = snapshots.data;
  if (!primary) return internalError();
  const start = Date.parse(appointment.startsAt);
  const context = await loadBookingContext(
    primary.serviceId,
    new Date(start - 2 * DAY_MS),
    new Date(start + 2 * DAY_MS),
    {
      excludeAppointmentId: appointment.id,
      additionalServices: rest.map((line) => line.serviceId),
    },
  );
  const changed = {
    status: "error" as const,
    error: serviceError(
      "SELECTION_CHANGED",
      "The services or barber changed. Review your selection and choose a new time.",
      409,
    ),
  };
  if (context.status === "error") return context.error.status === 404 ? changed : context;
  const { services, settings, service } = context.data;
  if (
    snapshots.data.some((line, i) => {
      const live = services?.[i];
      return (
        !live ||
        live.id !== line.serviceId ||
        live.pricePaise !== line.pricePaise ||
        live.durationMinutes !== line.durationMinutes ||
        line.quantity !== 1
      );
    }) ||
    service.pricePaise !== appointment.pricePaise + (appointment.discountPaise ?? 0) ||
    service.durationMinutes !== appointment.durationMinutes ||
    Date.parse(appointment.blockedUntil) !==
      start + (service.durationMinutes + settings.cleanupBufferMinutes) * 60_000
  )
    return changed;
  const date = localDateKey(appointment.startsAt, settings.timeZone);
  if (!date) return internalError();
  const availability = buildAvailability(
    { ...context.data, settings: { ...settings, minNoticeMinutes: 0 } },
    { service: primary.serviceId, staffId: appointment.staffId, from: date, to: date },
    now,
  );
  if (availability.status === "error")
    return availability.error.code === "STAFF_NOT_FOUND" ? changed : availability;
  if (
    !availability.data.anyBarber.some(
      (slot) => slot.staffId === appointment.staffId && Date.parse(slot.startsAt) === start,
    )
  )
    return changed;
  return { status: "ok", data: true };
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
    // A coupon booked earlier may still need its redemption counted; the
    // database function is a no-op once it was.
    await redeemCouponAfterConfirm(appointment.id, now);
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

  // A payment was already started for this hold (the first confirm created it).
  // Return the same payment link without checking or consuming a second OTP:
  // the OTP was consumed when the payment row was created.
  const pending = await resumePaymentForAppointment(appointment, now);

  if (pending.status === "error") {
    return pending;
  }

  if (pending.data !== null) {
    const details = await detailsFor(appointment, undefined, now);

    if (details.status === "error") {
      return details;
    }

    return {
      status: "ok",
      data: { ...details.data, manageToken: request.manageToken, payment: pending.data },
    };
  }

  const otp = await checkOtpCode(mobile, request.otpCode, now);

  if (otp.status === "error") {
    return otp;
  }

  const current = await verifyHeldSelection(appointment, now);
  if (current.status === "error") return current;

  const customer = await findOrCreateCustomer(mobile, request.fullName);

  if (customer.status === "error") {
    return customer;
  }

  const nowIso = now.toISOString();

  // SPEC §6: at most `max_upcoming_bookings_per_mobile` upcoming bookings per
  // mobile number. The mobile is only known now (the hold started as a guest
  // row), so this is the first place the limit can be checked. The current
  // hold is excluded by id.
  const [upcoming, limitSettings] = await Promise.all([
    listUpcomingAppointments(customer.data.id, nowIso),
    getBookingSettings(),
  ]);

  if (upcoming.status === "error" || limitSettings.status === "error") {
    return internalError();
  }

  const limit = limitSettings.data.maxUpcomingBookingsPerMobile;
  const upcomingCount = countUpcomingBookings(upcoming.data, now, appointment.id);

  if (upcomingCount >= limit) {
    return {
      status: "error",
      error: serviceError(
        "MAX_UPCOMING_BOOKINGS",
        `You already have ${limit} upcoming bookings for this mobile number. Manage or cancel one to book again.`,
        409,
        { limit, upcoming: upcomingCount },
      ),
    };
  }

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

  // Coupon: the code is only a hint. The coupon row, the hold price and now
  // are read here, the discount is computed on the server, and the stored
  // snapshot is written once (a retry gets the stored answer). An invalid code
  // stops the confirm before anything is charged or booked.
  const coupon = await applyCouponToBooking({
    appointmentId: appointment.id,
    code: request.couponCode,
    now,
  });

  if (coupon.status === "error") {
    return coupon;
  }

  let pricedAppointment = appointment;

  if (coupon.data !== null) {
    const refreshed = await findAppointmentById(appointment.id);

    if (refreshed.status === "error" || refreshed.data === null) {
      return internalError();
    }

    pricedAppointment = refreshed.data;
  }

  // Pay at shop is the default; a payment is only due for the A8 deposit or
  // when the owner turned on prepayment. When it is due the appointment stays
  // HELD (never confirmed here) until the signature-verified webhook confirms
  // the payment (docs/SPEC.md §2 rule 6). The browser only receives the
  // provider's hosted link.
  const started = await startPaymentForHeldAppointment({
    appointment: pricedAppointment,
    customer: customer.data,
    now,
  });

  if (started.status === "error") {
    return started;
  }

  if (started.data !== null) {
    // The OTP is consumed once the payment exists: a retry is answered by
    // resumePaymentForAppointment above, without a second code.
    await consumeOtpCode(otp.data.otpId, otp.data.maxAttempts, now);

    const latest = await findAppointmentById(appointment.id);
    const heldRow = latest.status === "ok" && latest.data !== null ? latest.data : appointment;
    const details = await detailsFor(heldRow, customer.data, now);

    if (details.status === "error") {
      return details;
    }

    return {
      status: "ok",
      data: { ...details.data, manageToken: request.manageToken, payment: started.data },
    };
  }

  // Transactional confirm: the held -> confirmed update and the A1 outbox
  // row commit together (confirm_booking_with_confirmation). If the A1 row
  // cannot be queued the appointment stays held, this answers 500 below and
  // the OTP is not consumed, so the customer can simply retry once the
  // missing rule/template is fixed. The manage/calendar URLs are built here
  // because only the server knows the site origin and the raw token.
  const confirmed = await confirmAppointmentWithConfirmation({
    appointmentId: appointment.id,
    customerId: customer.data.id,
    nowIso,
    manageUrl: absoluteUrl("/my-bookings"),
    calendarLine: calendarLineFor(appointment.id, request.manageToken),
  });

  if (confirmed.status === "error") {
    return internalError();
  }

  const confirmedByThisRequest = confirmed.data;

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

  if (confirmedByThisRequest) {
    // The RPC already queued A1 atomically with the confirm; do not enqueue
    // a second time here.
    await redeemCouponAfterConfirm(appointment.id, now);
    return detailsWithManageToken(confirmedRow, request.manageToken, customer.data, now);
  }

  // Lost the race above: the winner queued A1 when it confirmed. The replay
  // through managedDetails is dedupe-safe (it can only ever insert nothing).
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

/** Who proved they may change this booking; recorded in the audit log. */
type AppointmentActorRole = "customer_manage_token" | "customer_session" | DeskChange;

interface DeskSelection {
  id: string;
  expectedStart: string;
  staffId: string;
}

type DeskActor = Pick<AdminStaffIdentity, "staffId" | "role">;

async function loadDeskSelection(
  actor: DeskActor,
  selection: DeskSelection,
): Promise<ServiceResult<AppointmentRecord>> {
  if (!can(actor.role, "today.appointment_change")) {
    return { status: "error", error: serviceError("FORBIDDEN", "Desk access required.", 403) };
  }
  if (
    !isUuid(selection.id) ||
    !isUuid(selection.staffId) ||
    parseInstant(selection.expectedStart) === null
  ) {
    return validationError("Choose a booking.");
  }
  const row = await findAppointmentById(selection.id);
  if (row.status === "error") return bookingUnavailable();
  if (!row.data) return bookingNotFound();
  if (
    row.data.status !== "confirmed" ||
    row.data.staffId !== selection.staffId ||
    Date.parse(row.data.startsAt) !== Date.parse(selection.expectedStart)
  ) {
    return {
      status: "error",
      error: serviceError("INVALID_TRANSITION", "Booking changed. Refresh the schedule.", 409),
    };
  }
  return { status: "ok", data: row.data };
}

/** Slots use the original service snapshots, including combined duration and cleanup. */
export async function deskMoveOptions(
  actor: DeskActor,
  selection: DeskSelection,
  date: string,
  now = new Date(),
): Promise<ServiceResult<string[]>> {
  const row = await loadDeskSelection(actor, selection);
  if (row.status === "error") return row;
  const day = dayWindow(date);
  if (!day) return validationError("Choose a valid date.");
  const options = await rescheduleOptions(row.data, Date.parse(day.startsAt), {}, now);
  if (options.status === "error") return options;
  const slots = options.data.availability.data.barbers[0]?.slots ?? [];
  return {
    status: "ok",
    data: slots.filter((slot) => Date.parse(slot) !== Date.parse(row.data.startsAt)),
  };
}

/** The desk never receives a customer session, manage token or raw contact details. */
export async function changeBookingAtDesk(
  actor: DeskActor,
  selection: DeskSelection,
  change: { kind: "reschedule"; startsAt: string } | { kind: "cancel" },
  now = new Date(),
): Promise<
  ServiceResult<{
    startsAt: string;
    outcome: "moved" | "cancelled" | "cancelled_late" | "check_refund";
  }>
> {
  const row = await loadDeskSelection(actor, selection);
  if (row.status === "error") return row;
  const desk = {
    actorId: actor.staffId,
    staffId: row.data.staffId,
    expectedStart: row.data.startsAt,
  };
  if (change.kind === "cancel") {
    const result = await cancelAppointmentRow(row.data, {}, desk, now);
    if (result.status === "error") return result;
    return {
      status: "ok",
      data: {
        startsAt: result.data.startsAt,
        outcome:
          result.data.refund === null
            ? "check_refund"
            : result.data.late
              ? "cancelled_late"
              : "cancelled",
      },
    };
  }
  const target = parseInstant(change.startsAt);
  if (target === null || target === Date.parse(row.data.startsAt))
    return validationError("Choose a new time.");
  const result = await rescheduleAppointmentRow(row.data, target, {}, desk, now);
  if (result.status === "error") return result;
  return { status: "ok", data: { startsAt: result.data.startsAt, outcome: "moved" } };
}

async function rescheduleOptions(
  appointment: AppointmentRecord,
  startsAtMs: number,
  request: Pick<RescheduleBookingRequest, "staffId">,
  now: Date,
) {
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
  const pricePaise = Math.max(
    0,
    lines.reduce((sum, line) => sum + line.pricePaise * line.quantity, 0) -
      (appointment.discountPaise ?? 0),
  );

  const targetStart = new Date(startsAtMs);
  const context = await loadBookingContext(
    primaryServiceId,
    new Date(startsAtMs - 2 * DAY_MS),
    new Date(startsAtMs + 2 * DAY_MS),
    { excludeAppointmentId: appointment.id, additionalServices: serviceIds.slice(1) },
  );

  if (context.status === "error") {
    return context;
  }

  const settings = context.data.settings;
  const deadlineMs = Date.parse(appointment.startsAt) - settings.freeCancelHours * HOUR_MS;

  if (now.getTime() > deadlineMs) {
    return {
      status: "error" as const,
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

  return {
    status: "ok" as const,
    data: { availability, targetStaffId, targetStart, settings, pricePaise, durationMinutes },
  };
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

  return rescheduleAppointmentRow(loaded.data, startsAtMs, request, "customer_manage_token", now);
}

/**
 * POST /api/v1/me/appointments/[id]/reschedule, authenticated by the customer
 * session. Ownership is checked before any booking rule runs: another
 * customer's appointment gets the same 404 as an unknown id, so the endpoint
 * is not an existence oracle.
 */
export async function rescheduleMyAppointment(
  token: string,
  id: string,
  request: RescheduleBookingRequest,
  now: Date = new Date(),
): Promise<ServiceResult<RescheduleResponse>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  if (!isUuid(id)) {
    return validationError("The booking id must be a uuid.");
  }

  const startsAtMs = parseInstant(request.startsAt);

  if (startsAtMs === null) {
    return validationError("startsAt must be an ISO instant with an offset.");
  }

  const loaded = await findAppointmentById(id);

  if (loaded.status === "error") {
    return internalError();
  }

  if (loaded.data === null || loaded.data.customerId !== session.data.customer.id) {
    return bookingNotFound();
  }

  return rescheduleAppointmentRow(loaded.data, startsAtMs, request, "customer_session", now);
}

/** The rules shared by both authentications, once ownership is proven. */
async function rescheduleAppointmentRow(
  appointment: AppointmentRecord,
  startsAtMs: number,
  request: Pick<RescheduleBookingRequest, "staffId">,
  actorRole: AppointmentActorRole,
  now: Date,
): Promise<ServiceResult<RescheduleResponse>> {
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

    await notifyRescheduled(appointment, appointment, now);

    return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
  }

  const options = await rescheduleOptions(appointment, startsAtMs, request, now);
  if (options.status === "error") return options;
  const { availability, targetStaffId, targetStart, settings, pricePaise, durationMinutes } =
    options.data;
  const barber = availability.data.barbers[0];
  const isFree = barber?.slots.some((slot) => Date.parse(slot) === startsAtMs) ?? false;

  if (!isFree) {
    return slotTaken(availability.data, targetStaffId, targetStart);
  }

  const blockedUntil = new Date(
    startsAtMs + (durationMinutes + settings.cleanupBufferMinutes) * MINUTE_MS,
  );

  // Transactional move: the time/staff update, the superseded A2/A3 rows and
  // the A4 customer/barber notices commit together. A failed notice (for
  // example a missing A4 rule) rolls the move back, so the booking and its
  // reminders can never disagree about when it starts.
  const updated = await rescheduleAppointmentWithChangeNotices({
    ...(typeof actorRole === "object" && { desk: actorRole }),
    id: appointment.id,
    startsAt: targetStart.toISOString(),
    blockedUntil: blockedUntil.toISOString(),
    staffId: targetStaffId,
    durationMinutes,
    pricePaise,
    nowIso: now.toISOString(),
    manageUrl: absoluteUrl("/my-bookings"),
    timeZone: settings.timeZone,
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

    await notifyRescheduled(appointment, again.data, now);

    return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
  }

  // Desk changes write their audit in the same transaction as the change.
  if (typeof actorRole === "string")
    await insertAuditLog({
      action: "booking.reschedule",
      entityTable: "appointments",
      entityId: appointment.id,
      actorRole,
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

  // A4 already committed with the move above (superseded reminders included);
  // the audit row and the A6 offer below stay separate best-effort writes, as
  // before - neither is part of the booking/outbox transaction.

  // The old slot is free now. Offer it to the waitlist (A6); best effort and
  // never allowed to turn a successful reschedule into an error.
  await offerFreedSlot({
    appointmentId: appointment.id,
    freedStartsAt: appointment.startsAt,
    freedStaffId: appointment.staffId,
    now,
  });

  return { status: "ok", data: { ...details.data, previousStartsAt: appointment.startsAt } };
}

/**
 * A4 replay after a move that already happened (idempotent retry at the target
 * time, or a lost race someone else won): the customer and barber notices are
 * queued and the old A2/A3 reminders superseded. Best effort by design - the
 * booking already moved, so this never turns a successful change into an
 * error, and the dedupe keys make a replay insert nothing new. The normal
 * move queues A4 inside its transaction instead (see the reschedule RPC).
 */
async function notifyRescheduled(
  previous: AppointmentRecord,
  current: AppointmentRecord,
  now: Date,
): Promise<void> {
  await enqueueBookingChangeNotice({
    appointmentId: current.id,
    customerId: current.customerId,
    change: "rescheduled",
    previousStartsAt: previous.startsAt,
    now,
  });
}

/**
 * A4 replay after a cancel that already happened (idempotent retry or lost
 * race): queue the notices and drop the pending reminders, dedupe-safe. The
 * normal cancel queues A4 inside its transaction instead.
 */
async function notifyCancelled(cancelled: AppointmentRecord, now: Date): Promise<void> {
  await enqueueBookingChangeNotice({
    appointmentId: cancelled.id,
    customerId: cancelled.customerId,
    change: "cancelled",
    previousStartsAt: cancelled.startsAt,
    now,
  });
}

export interface CancelBookingRequest {
  reason?: string;
}

export interface CancelBookingResponse {
  id: string;
  status: "cancelled";
  startsAt: string;
  /** True when the free window had passed: no refund is made by default. */
  late: boolean;
  /** When free cancellation ended for this booking. */
  freeCancellationUntil: string;
  /**
   * Refund outcome when one could be decided: the amount refunded or kept in
   * flight, and its status. Null when the refund could not be read or recorded
   * (the cancel itself still succeeded).
   */
  refund: CancellationRefundSummary | null;
}

/**
 * POST /api/v1/bookings/[id]/cancel, authenticated by the manage token.
 *
 * Allowed any time before the start. Inside the free window a paid booking is
 * refunded (the shop rule: full refund if cancelled 2 hours before); after it,
 * the booking is still cancelled but flagged `late` and nothing is refunded by
 * default. Cancelling twice is a success, never a second transition error, and
 * it never refunds twice.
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

  return cancelAppointmentRow(loaded.data, request, "customer_manage_token", now);
}

/**
 * POST /api/v1/me/appointments/[id]/cancel, authenticated by the customer
 * session. Ownership is checked before any booking rule runs: another
 * customer's appointment gets the same 404 as an unknown id.
 */
export async function cancelMyAppointment(
  token: string,
  id: string,
  request: CancelBookingRequest = {},
  now: Date = new Date(),
): Promise<ServiceResult<CancelBookingResponse>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  if (!isUuid(id)) {
    return validationError("The booking id must be a uuid.");
  }

  const loaded = await findAppointmentById(id);

  if (loaded.status === "error") {
    return internalError();
  }

  if (loaded.data === null || loaded.data.customerId !== session.data.customer.id) {
    return bookingNotFound();
  }

  return cancelAppointmentRow(loaded.data, request, "customer_session", now);
}

/** The rules shared by both authentications, once ownership is proven. */
async function cancelAppointmentRow(
  appointment: AppointmentRecord,
  request: CancelBookingRequest,
  actorRole: AppointmentActorRole,
  now: Date,
): Promise<ServiceResult<CancelBookingResponse>> {
  const settings = await getBookingSettings();

  if (settings.status === "error") {
    return bookingUnavailable();
  }

  const startsAtMs = Date.parse(appointment.startsAt);
  const deadlineMs = startsAtMs - settings.data.freeCancelHours * HOUR_MS;
  const freeCancellationUntil = new Date(deadlineMs).toISOString();

  // Idempotent: already cancelled is a success. `late` is derived from when it
  // was actually cancelled, so a retry does not change the answer. The refund
  // is idempotent too: a retry finishes a pending refund, never starts another.
  if (appointment.status === "cancelled") {
    // A4 replay: a crash after the cancel but before the change notice was
    // queued must not lose the customer/barber notice. Re-running it is
    // dedupe-safe - the `cancelled` key is once per appointment, so a normal
    // retry inserts nothing new (docs/SPEC.md §8). This mirrors the
    // reschedule replay above and the lost-race branch below.
    await notifyCancelled(appointment, now);

    return {
      status: "ok",
      data: {
        id: appointment.id,
        status: "cancelled",
        startsAt: appointment.startsAt,
        late: wasLate(appointment.cancelledAt, deadlineMs),
        freeCancellationUntil,
        refund: await refundAfterCancel(appointment, settings.data, now),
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
  const origin = typeof actorRole === "object" ? "desk" : "customer";
  const reason = request.reason ?? `${origin}_cancelled${late ? "_late" : ""}`;
  // Transactional cancel: the status change, the superseded A2/A3 reminders
  // and the A4 customer/barber notices commit together. A failed notice
  // rolls the cancel back and answers 500 here; the booking stays confirmed
  // and the customer can retry. (The refund and the A6 offer below remain
  // separate idempotent steps after the commit, as before.)
  const cancelled = await cancelAppointmentWithChangeNotices({
    ...(typeof actorRole === "object" && { desk: actorRole }),
    id: appointment.id,
    nowIso: now.toISOString(),
    cancelReason: reason,
    manageUrl: absoluteUrl("/my-bookings"),
    timeZone: settings.data.timeZone,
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
      await notifyCancelled(again.data, now);

      return {
        status: "ok",
        data: {
          id: again.data.id,
          status: "cancelled",
          startsAt: again.data.startsAt,
          late: wasLate(again.data.cancelledAt, deadlineMs),
          freeCancellationUntil,
          refund: await refundAfterCancel(again.data, settings.data, now),
        },
      };
    }

    if (again.data.status !== "confirmed") {
      return notCancellable();
    }

    return internalError();
  }

  if (typeof actorRole === "string")
    await insertAuditLog({
      action: "booking.cancel",
      entityTable: "appointments",
      entityId: appointment.id,
      actorRole,
      before: { status: appointment.status, startsAt: appointment.startsAt },
      after: { status: "cancelled", late, reason },
    });

  // A4 already committed with the cancel above (superseded reminders included).

  // A6: the chair is free; offer it to the first matching waitlist entry. A
  // failed offer must not undo the cancel.
  await offerFreedSlot({
    appointmentId: appointment.id,
    freedStartsAt: appointment.startsAt,
    freedStaffId: appointment.staffId,
    now,
  });

  return {
    status: "ok",
    data: {
      id: appointment.id,
      status: "cancelled",
      startsAt: appointment.startsAt,
      late,
      freeCancellationUntil,
      refund: await refundAfterCancel(appointment, settings.data, now),
    },
  };
}

/**
 * Refunds a cancelled booking after the cancel was persisted.
 *
 * Best effort by design: the booking is already cancelled, so a refund that
 * cannot be decided or recorded must not turn that into an error. The refund
 * service itself is idempotent and stores a pending intent before calling the
 * provider, so the returned summary can be `pending` while the money is safe.
 *
 * When it does fail, the failure is written to the audit log instead of being
 * dropped: the appointment id, the payment id when known and the error code.
 * The intent rows that already exist are retried by the next cancel replay,
 * webhook retry or reconciliation with the same idempotency key; if storing the
 * intent is what failed, the audit row is the record of it.
 */
async function refundAfterCancel(
  appointment: AppointmentRecord,
  settings: BookingSettings,
  now: Date,
): Promise<CancellationRefundSummary | null> {
  const refund = await refundForCancellation({
    appointmentId: appointment.id,
    startsAt: appointment.startsAt,
    freeCancelHours: settings.freeCancelHours,
    now,
  });

  if (refund.status === "ok") {
    return refund.data;
  }

  await insertAuditLog({
    action: "payments.refund_failed",
    entityTable: "appointments",
    entityId: appointment.id,
    actorRole: "system",
    before: { startsAt: appointment.startsAt, reason: "customer_cancelled" },
    after: {
      appointmentId: appointment.id,
      paymentId: paymentIdFromDetails(refund.error.details),
      errorCode: refund.error.code,
      retryable: true,
    },
  });

  return null;
}

/** The payment id the refund service attached to its error, when it did. */
function paymentIdFromDetails(details: unknown): string | null {
  if (typeof details !== "object" || details === null) {
    return null;
  }

  const paymentId = (details as { paymentId?: unknown }).paymentId;

  return typeof paymentId === "string" ? paymentId : null;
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

/**
 * The A1 calendar line for a raw manage token. Mirrors the payload built by
 * enqueueBookingConfirmation (lib/server/booking-automation.ts) so the
 * transactional confirm writes exactly the row the enqueue path would have.
 */
function calendarLineFor(appointmentId: string, manageToken: string): string {
  return `Add to calendar: ${absoluteUrl(
    `/api/v1/bookings/${appointmentId}/calendar.ics?token=${encodeURIComponent(manageToken)}`,
  )}`;
}

/** Booking details plus the manage token, without queueing anything. */
async function detailsWithManageToken(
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

/**
 * Replay path only (an already-confirmed retry, or a confirm lost race): the
 * booking exists and its A1 was queued by whoever confirmed it, so this
 * best-effort enqueue can only ever be a dedupe-safe duplicate - it exists so
 * a crash after a non-transactional confirm (payment webhook, waitlist claim)
 * cannot lose the confirmation. The normal fresh confirm does not use it: the
 * confirming transaction already wrote the A1 row.
 */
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

  // A1: the confirmation is queued, never sent here. Best effort - the booking
  // already exists and must not fail because a message could not be queued.
  await enqueueBookingConfirmation({
    appointmentId: appointment.id,
    customerId: appointment.customerId,
    manageToken,
    now,
  });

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
      discountPaise: appointment.discountPaise ?? 0,
      couponCode: appointment.couponCode ?? null,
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
