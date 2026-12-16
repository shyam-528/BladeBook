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
export const QUEUE_ATTEMPT_ACTION = "queue_attempt";
export const SESSION_ATTEMPT_ACTION = "session_attempt";
export const ME_REQUEST_ACTION = "me_request";
export const JOB_RUNNER_ACTION = "job_runner";
export const OUTBOX_RUNNER_ACTION = "outbox_runner";

/**
 * Hourly budget for the secret-authenticated internal job endpoints. A daily
 * reconciliation needs a handful of runs (retries after a provider failure);
 * the cap only stops a leaked secret from being used as a free API.
 */
export const JOB_RUNNER_RUNS_PER_HOUR = 30;

/**
 * Hourly budget for the outbox worker endpoint. pg_cron calls it every minute
 * (60 runs an hour, docs/SPEC.md §3), so it cannot share the daily-job bucket
 * above; 120 leaves room for manual runs and retries while still bounding a
 * leaked secret.
 */
export const OUTBOX_RUNNER_RUNS_PER_HOUR = 120;

/**
 * My bookings pages load a few reads per visit, so the customer bucket is much
 * wider than the OTP-driven ones. It still stops a scripted token or endpoint
 * brute force. Not configurable: there is deliberately no new setting (and no
 * migration) for T6.
 */
export const ME_REQUESTS_PER_HOUR = 120;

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

/** Queue and waitlist joins: their own bucket, sized like booking attempts. */
export async function checkQueueAttemptLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    QUEUE_ATTEMPT_ACTION,
    ip,
    "Too many queue attempts. Please try again later.",
    now,
  );
}

/**
 * My bookings sign-in (POST /api/v1/me/session). Sized like the booking
 * bucket: a wrong or expired code is an authentication failure, so it gets a
 * security-sized budget rather than the wide read budget.
 */
export async function checkSessionAttemptLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    SESSION_ATTEMPT_ACTION,
    ip,
    "Too many sign-in attempts. Please try again later.",
    now,
  );
}

/** Every /api/v1/me read and preference write, per IP. */
export async function checkMeRequestLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    ME_REQUEST_ACTION,
    ip,
    "Too many requests. Please try again later.",
    now,
    ME_REQUESTS_PER_HOUR,
  );
}

/**
 * Internal job endpoints (secret-authenticated), per IP. Applied after the
 * secret check, so an unauthenticated caller never reaches the database.
 */
export async function checkJobRunnerLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    JOB_RUNNER_ACTION,
    ip,
    "Too many job runs. Please try again later.",
    now,
    JOB_RUNNER_RUNS_PER_HOUR,
  );
}

/**
 * The outbox worker endpoint, per IP. Its own bucket because pg_cron runs it
 * every minute.
 */
export async function checkOutboxRunnerLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    OUTBOX_RUNNER_ACTION,
    ip,
    "Too many worker runs. Please try again later.",
    now,
    OUTBOX_RUNNER_RUNS_PER_HOUR,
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
  limit?: number,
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

  if (recent.data >= (limit ?? settings.data.bookingRateLimitPerHour)) {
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
