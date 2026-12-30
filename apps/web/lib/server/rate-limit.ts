import { createHash } from "node:crypto";
import { isIP } from "node:net";
import {
  bookingRetryEvent,
  countRecentRateLimitEvents,
  getSecuritySettings,
  recordRateLimitEvent,
} from "@/lib/data/rate-limit";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Booking and manage-attempt rate limiting (Phase 3 T3/T4).
 *
 * One sliding-hour bucket per IP and action, sized by
 * `booking_rate_limit_per_hour` (10 by default). Attempts are recorded in
 * `rate_limit_events` because there is no other row to count for a hold that
 * was never created. Reschedule and cancel share the manage bucket: both are
 * authenticated by the manage token.
 */

export const BOOKING_ATTEMPT_ACTION = "booking_attempt";
export const MANAGE_ATTEMPT_ACTION = "manage_attempt";
export const QUEUE_ATTEMPT_ACTION = "queue_attempt";
export const SESSION_ATTEMPT_ACTION = "session_attempt";
export const ME_REQUEST_ACTION = "me_request";
export const JOB_RUNNER_ACTION = "job_runner";
export const OUTBOX_RUNNER_ACTION = "outbox_runner";
export const WHATSAPP_INBOUND_ACTION = "whatsapp_inbound";
export const FEEDBACK_ATTEMPT_ACTION = "feedback_attempt";

/**
 * Inbound WhatsApp bot throttle, per phone hash. A real customer sends a
 * handful of messages a minute at most; ten leaves room for a fast menu
 * exchange while stopping a script from driving the bot (and its replies) in a
 * loop. One minute is the window because that is the abuse shape here, unlike
 * the hourly booking buckets.
 */
export const WHATSAPP_INBOUND_WINDOW_MS = 60_000;
export const WHATSAPP_INBOUND_MESSAGES_PER_MINUTE = 10;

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
 * wider than the booking limits. It still stops a scripted token or endpoint
 * brute force. Not configurable: there is deliberately no new setting (and no
 * migration) for T6.
 */
export const ME_REQUESTS_PER_HOUR = 120;

/**
 * Staff sign-in throttle. Supabase Auth has its own per-IP defaults, but the
 * admin login is the door to every staff role, so the app adds a sliding
 * 15-minute window per IP and per email before the password is verified.
 * Both numbers are policy constants rather than settings: the settings table
 * already holds the customer-facing limits, and changing a sign-in limit is a
 * code change a reviewer should see.
 */
export const ADMIN_LOGIN_IP_ACTION = "admin_login_ip";
export const ADMIN_LOGIN_EMAIL_ACTION = "admin_login_email";
export const ADMIN_LOGIN_WINDOW_MINUTES = 15;
export const ADMIN_LOGIN_IP_ATTEMPTS = 10;
export const ADMIN_LOGIN_EMAIL_ATTEMPTS = 5;

const HOUR_MS = 3_600_000;
const ADMIN_LOGIN_WINDOW_MS = ADMIN_LOGIN_WINDOW_MINUTES * 60_000;

/** The headers surface shared by a `Request` and Next's `headers()` result. */
export interface RequestHeaders {
  headers: { get(name: string): string | null };
}

/** First usable client IP from the proxy headers, or null. */
export function clientIp(request: RequestHeaders): string | null {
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
  // Only loopback traffic on the development server gets the local test budget.
  // The database setting also controls login and other unrelated actions.
  const localTest =
    process.env.NODE_ENV === "development" &&
    (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1");
  return checkHourlyAttemptLimit(
    BOOKING_ATTEMPT_ACTION,
    ip,
    "Too many booking attempts. Please try again later.",
    now,
    localTest ? 1000 : undefined,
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
 * Customer registration and sign-in. Sized like the booking
 * bucket: a wrong password is an authentication failure, so it gets a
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

/**
 * The public feedback form, per IP. The token already bounds what a caller can
 * reach; this stops a script from hammering the endpoint with guessed tokens.
 */
export async function checkFeedbackAttemptLimit(
  ip: string | null,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  return checkHourlyAttemptLimit(
    FEEDBACK_ATTEMPT_ACTION,
    ip,
    "Too many feedback attempts. Please try again later.",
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
 * Inbound WhatsApp bot messages, per phone hash (Phase 7 T1). STOP is handled
 * before this, so an opt-out is never throttled. A limited message is dropped
 * silently: replying "too many messages" would amplify the flood.
 */
export async function checkWhatsAppInboundLimit(
  bucketKey: string,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  const sinceIso = new Date(now.getTime() - WHATSAPP_INBOUND_WINDOW_MS).toISOString();
  const recent = await countRecentRateLimitEvents(WHATSAPP_INBOUND_ACTION, bucketKey, sinceIso);

  if (recent.status === "error") {
    return botUnavailable();
  }

  if (recent.data >= WHATSAPP_INBOUND_MESSAGES_PER_MINUTE) {
    return {
      status: "error",
      error: serviceError("RATE_LIMITED", "Too many messages. Please wait a minute.", 429),
    };
  }

  const recorded = await recordRateLimitEvent(WHATSAPP_INBOUND_ACTION, bucketKey);

  return recorded.status === "error" ? botUnavailable() : { status: "ok", data: true };
}

function botUnavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "AUTOMATION_UNAVAILABLE",
      "The WhatsApp assistant is unavailable right now.",
      503,
    ),
  };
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
 * Staff sign-in attempt limit, checked before the password is verified.
 *
 * The attempt is counted against both buckets and recorded only when both are
 * under the limit, so one submit costs exactly one event per bucket and a
 * successful sign-in consumes no more than a failed one. The email bucket uses
 * a SHA-256 digest: the bucket only needs to be stable, and rate_limit_events
 * should not become a list of staff email addresses. A database failure fails
 * closed (sign-in unavailable) rather than letting attempts through unchecked.
 */
export async function checkAdminLoginLimit(
  ip: string | null,
  email: string,
  now: Date = new Date(),
): Promise<ServiceResult<true>> {
  const sinceIso = new Date(now.getTime() - ADMIN_LOGIN_WINDOW_MS).toISOString();
  const emailBucket = emailBucketKey(email);

  if (ip !== null) {
    const recentForIp = await countRecentRateLimitEvents(ADMIN_LOGIN_IP_ACTION, ip, sinceIso);

    if (recentForIp.status === "error") {
      return signInUnavailable();
    }

    if (recentForIp.data >= ADMIN_LOGIN_IP_ATTEMPTS) {
      return signInRateLimited();
    }
  }

  const recentForEmail = await countRecentRateLimitEvents(
    ADMIN_LOGIN_EMAIL_ACTION,
    emailBucket,
    sinceIso,
  );

  if (recentForEmail.status === "error") {
    return signInUnavailable();
  }

  if (recentForEmail.data >= ADMIN_LOGIN_EMAIL_ATTEMPTS) {
    return signInRateLimited();
  }

  if (ip !== null) {
    const recordedForIp = await recordRateLimitEvent(ADMIN_LOGIN_IP_ACTION, ip);

    if (recordedForIp.status === "error") {
      return signInUnavailable();
    }
  }

  const recordedForEmail = await recordRateLimitEvent(ADMIN_LOGIN_EMAIL_ACTION, emailBucket);

  return recordedForEmail.status === "error" ? signInUnavailable() : { status: "ok", data: true };
}

/** Stable, non-reversible bucket key for the per-email sign-in limit. */
export function emailBucketKey(email: string): string {
  const digest = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

  return `sha256:${digest}`;
}

function signInRateLimited(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("RATE_LIMITED", "Too many sign-in attempts. Please try again later.", 429),
  };
}

function signInUnavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "INTERNAL_ERROR",
      "Sign-in is unavailable right now. Please try again later.",
      503,
    ),
  };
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

  const maximum = Math.ceil(limit ?? settings.data.bookingRateLimitPerHour);
  if (recent.data >= maximum) {
    let details: { retryAfterSeconds: number } | undefined;
    if (action === BOOKING_ATTEMPT_ACTION) {
      // If the limit was lowered, more than one event may need to leave the window.
      const event = await bookingRetryEvent(action, ip, sinceIso, recent.data - maximum);
      if (event) {
        // The count includes the boundary instant. Round past it, even on an exact second.
        const remaining = Date.parse(event) + HOUR_MS - now.getTime();
        if (Number.isFinite(remaining)) {
          details = { retryAfterSeconds: Math.max(1, Math.floor(remaining / 1000) + 1) };
        }
      }
    }
    return {
      status: "error",
      error: serviceError("RATE_LIMITED", message, 429, details),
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
