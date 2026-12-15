/**
 * OTP purposes (Phase 3 T6).
 *
 * A code is scoped to the action it authorises. Booking confirmation uses
 * `booking`; signing in to My bookings uses `session`. Keeping the values in a
 * dependency-free module lets both the Zod schemas and the OTP service refer to
 * them without importing the database layer into a schema test.
 */

export const OTP_PURPOSE_BOOKING = "booking";
export const OTP_PURPOSE_SESSION = "session";

export const OTP_PURPOSES = [OTP_PURPOSE_BOOKING, OTP_PURPOSE_SESSION] as const;

export type OtpPurpose = (typeof OTP_PURPOSES)[number];
