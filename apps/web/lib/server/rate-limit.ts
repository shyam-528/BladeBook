import { isIP } from "node:net";
import {
  countRecentRateLimitEvents,
  getSecuritySettings,
  recordRateLimitEvent,
} from "@/lib/data/otp";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Booking and manage-attempt rate limiting (Phase 3 T3/T4).
 *
 * One sliding-hour bucket per IP and action, sized by
 * `booking_rate_limit_per_hour` (10 by default). Attempts are recorded in
 * `rate_limit_events` because there is no other row to count for a hold that
 * was never created. Reschedule and cancel share the manage bucket: both are
 * authenticated by the manage token, not by OTP.
 */

export const BOOKING_ATTEMPT_ACTION = "booking_attempt";
export const MANAGE_ATTEMPT_ACTION = "manage_attempt";

const HOUR_MS = 3_600_000;

/** First usable client IP from the proxy headers, or null. */
export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");

  if (forwarded !== null) {
    for (const part of forwarded.split(",")) {
      const candidate = part.trim();

      if (candidate.length > 0 && isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }

  const real = (request.headers.get("x-real-ip") ?? "").trim();

  return real.length > 0 && isIP(real) !== 0 ? real : null;
}

/** Hold creation and confirm: the booking-attempt bucket. */
export async function checkBookingAttemptLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    BOOKING_ATTEMPT_ACTION,
    ip,
    "Too many booking attempts. Please try again later.",
    now,
  );
}

/** Reschedule and cancel: their own bucket, so changing a booking never eats the booking budget. */
export async function checkManageAttemptLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    MANAGE_ATTEMPT_ACTION,
    ip,
    "Too many booking changes. Please try again later.",
    now,
  );
}

/**
 * Refuses the attempt when the IP already used its hourly budget for the
 * action. Without a usable IP (plain local development) nothing is limited;
 * the database constraints still protect the slot.
 */
async function checkHourlyAttemptLimit(
  action: string,
  ip: string | null,
  message: string,
  now: Date,
): Promise<ServiceResult<true>> {
  if (ip === null) {
    return { status: "ok", data: true };
  }

  const settings = await getSecuritySettings();

  if (settings.status === "error") {
    return unavailable();
  }

  const sinceIso = new Date(now.getTime() - HOUR_MS).toISOString();
  const recent = await countRecentRateLimitEvents(action, ip, sinceIso);

  if (recent.status === "error") {
    return unavailable();
  }

  if (recent.data >= settings.data.bookingRateLimitPerHour) {
    return {
      status: "error",
      error: serviceError("RATE_LIMITED", message, 429),
    };
  }

  const recorded = await recordRateLimitEvent(action, ip);

  if (recorded.status === "error") {
    return unavailable();
  }

  return { status: "ok", data: true };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Booking is unavailable right now. Please try again later.",
      503,
    ),
  };
}
