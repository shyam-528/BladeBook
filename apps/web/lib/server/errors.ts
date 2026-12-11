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
  | "HOLD_NOT_FOUND"
  | "HOLD_NOT_RELEASABLE"
  | "HOLD_EXPIRED"
  | "BOOKING_NOT_FOUND"
  | "BOOKING_NOT_CONFIRMABLE"
  | "BOOKING_NOT_RESCHEDULABLE"
  | "BOOKING_NOT_CANCELLABLE"
  | "RESCHEDULE_WINDOW_CLOSED"
  | "CANCEL_WINDOW_CLOSED"
  | "OTP_INVALID"
  | "OTP_EXPIRED"
  | "OTP_ATTEMPTS_EXCEEDED"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "BOOKING_UNAVAILABLE"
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
