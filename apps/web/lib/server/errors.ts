/**
 * Result types shared by the booking services.
 *
 * A service either succeeds with data or fails with an error that already
 * carries the HTTP status the route should return. Keeping the mapping here
 * means every endpoint answers with the same shape and the same codes.
 */

export type ServiceErrorCode =
  | "VALIDATION_ERROR"
  | "SERVICE_NOT_FOUND"
  | "STAFF_NOT_FOUND"
  | "SLOT_TAKEN"
  | "SELECTION_CHANGED"
  | "HOLD_NOT_FOUND"
  | "HOLD_NOT_RELEASABLE"
  | "HOLD_EXPIRED"
  | "BOOKING_NOT_FOUND"
  | "BOOKING_NOT_CONFIRMABLE"
  | "BOOKING_NOT_RESCHEDULABLE"
  | "BOOKING_NOT_CANCELLABLE"
  | "BOOKING_NOT_ACTIVE"
  | "MAX_UPCOMING_BOOKINGS"
  | "RESCHEDULE_WINDOW_CLOSED"
  | "CANCEL_WINDOW_CLOSED"
  | "QUEUE_NOT_FOUND"
  | "QUEUE_ALREADY_JOINED"
  | "QUEUE_CLOSED"
  | "QUEUE_UNAVAILABLE"
  | "WAITLIST_NOT_FOUND"
  | "WAITLIST_NOT_CLAIMABLE"
  | "WAITLIST_OFFER_EXPIRED"
  | "WAITLIST_ALREADY_CLAIMED"
  | "WAITLIST_ALREADY_JOINED"
  | "CUSTOMER_NOT_FOUND"
  | "PAYMENT_NOT_FOUND"
  | "PAYMENT_NOT_REQUIRED"
  | "PAYMENT_UNAVAILABLE"
  | "PAYMENT_FAILED"
  | "COUPON_NOT_FOUND"
  | "COUPON_INACTIVE"
  | "COUPON_NOT_STARTED"
  | "COUPON_EXPIRED"
  | "COUPON_MIN_ORDER"
  | "COUPON_USAGE_LIMIT"
  | "COUPON_INVALID"
  | "SELF_REFERRAL"
  | "FEEDBACK_LINK_INVALID"
  | "OTP_INVALID"
  | "OTP_EXPIRED"
  | "OTP_ATTEMPTS_EXCEEDED"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "SESSION_INVALID"
  | "SESSION_UNAVAILABLE"
  | "FORBIDDEN"
  | "APPOINTMENT_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "TOO_EARLY"
  | "QUEUE_ENTRY_NOT_FOUND"
  | "QUEUE_EMPTY"
  | "QUEUE_INVALID_TRANSITION"
  | "DUPLICATE"
  | "OVERLAP"
  | "NOT_FOUND"
  | "BOOKING_UNAVAILABLE"
  | "AUTOMATION_UNAVAILABLE"
  | "TEMPLATE_NOT_FOUND"
  | "STAFF_CONTACT_MISSING"
  | "MESSAGE_CHANNEL_UNAVAILABLE"
  | "TEST_SEND_FAILED"
  | "INTERNAL_ERROR";

export interface ServiceError {
  code: ServiceErrorCode;
  message: string;
  /** HTTP status the route handler should use. */
  status: number;
  /** Extra machine-readable context, for example alternative slots. */
  details?: unknown;
}

export type ServiceResult<T> = { status: "ok"; data: T } | { status: "error"; error: ServiceError };

export function serviceError(
  code: ServiceErrorCode,
  message: string,
  status: number,
  details?: unknown,
): ServiceError {
  return details === undefined ? { code, message, status } : { code, message, status, details };
}

export const BOOKING_UNAVAILABLE_MESSAGE =
  "Booking is unavailable right now. Please try again later.";
