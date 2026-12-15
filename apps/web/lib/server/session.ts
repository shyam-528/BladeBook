import { findCustomerByMobile, findCustomerById, type CustomerDetails } from "@/lib/data/booking";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { checkOtpCode, consumeOtpCode } from "@/lib/server/otp";
import { OTP_PURPOSE_SESSION } from "@/lib/server/otp-purpose";
import {
  createSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "@/lib/server/session-token";
import { normalizeIndianMobile } from "@/lib/server/validation";

/**
 * Customer sign-in for My bookings (Phase 3 T6).
 *
 * No account and no password: the customer proves control of the mobile with a
 * one-time code and receives a short-lived signed token. The code is requested
 * with purpose `session` (POST /api/v1/otp `{ mobile, purpose: "session" }`),
 * so a booking code can never be replayed as a sign-in and vice versa.
 *
 * The token carries only the customer id. It does not prove the mobile number
 * again on every request; instead `requireSession` re-reads the customer row, so
 * a deleted customer invalidates the token immediately.
 */

/** Longest accepted OTP, matching the schema. */
const MAX_OTP_LENGTH = 12;

export interface CreateSessionRequest {
  mobile: string;
  otpCode: string;
}

export interface SessionSummary {
  token: string;
  expiresAt: string;
  customer: { fullName: string };
}

export async function createSession(
  request: CreateSessionRequest,
  now: Date = new Date(),
): Promise<ServiceResult<SessionSummary>> {
  const mobile = normalizeIndianMobile(request.mobile);

  // The schema enforces a 6-digit code; this is a defensive bound on the
  // service boundary, where other callers (jobs, tests) may pass anything.
  if (mobile === null || request.otpCode.length > MAX_OTP_LENGTH) {
    return validationError("Enter a valid Indian mobile number and the code we sent.");
  }

  const otp = await checkOtpCode(mobile, request.otpCode, now, OTP_PURPOSE_SESSION);

  if (otp.status === "error") {
    return otp;
  }

  const customer = await findCustomerByMobile(mobile);

  if (customer.status === "error") {
    return internalError();
  }

  if (customer.data === null) {
    // The number is verified but has never booked, so there is nothing to sign
    // in to and no customer row is created just to store a session.
    return {
      status: "error",
      error: serviceError(
        "CUSTOMER_NOT_FOUND",
        "We could not find any bookings for this number yet.",
        404,
      ),
    };
  }

  const created = createSessionToken({ customerId: customer.data.id, now });

  if (created === null) {
    // SESSION_SECRET is missing or too short. Never fall back to another
    // secret: an unsigned session would be a security hole.
    return {
      status: "error",
      error: serviceError(
        "SESSION_UNAVAILABLE",
        "Sign-in is unavailable right now. Please try again later.",
        503,
      ),
    };
  }

  // Consumed only once the session exists; a failure above leaves the code
  // usable until its normal expiry.
  await consumeOtpCode(otp.data.otpId, otp.data.maxAttempts, now);

  return {
    status: "ok",
    data: {
      token: created.token,
      expiresAt: created.expiresAt,
      customer: { fullName: customer.data.fullName },
    },
  };
}

export interface SessionContext {
  customer: CustomerDetails;
  token: SessionPayload;
}

/**
 * Resolves a `Authorization: Bearer <session token>` value to the customer it
 * names. An expired, edited, wrong-audience or unknown-customer token all get
 * the same 401, so the endpoint is not an oracle for token contents.
 */
export async function requireSession(
  token: string,
  now: Date = new Date(),
): Promise<ServiceResult<SessionContext>> {
  const payload = verifySessionToken(token, now);

  if (payload === null) {
    return sessionInvalid();
  }

  const customer = await findCustomerById(payload.sub);

  if (customer.status === "error") {
    return internalError();
  }

  if (customer.data === null) {
    return sessionInvalid();
  }

  return { status: "ok", data: { customer: customer.data, token: payload } };
}

function sessionInvalid() {
  return {
    status: "error" as const,
    error: serviceError("SESSION_INVALID", "Please sign in again to continue.", 401),
  };
}

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
