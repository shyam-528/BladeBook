import {
  isLowRating,
  MAX_FEEDBACK_COMMENT_LENGTH,
  parseMessageUrl,
} from "@/lib/automation/retention";
import { findCustomerById } from "@/lib/data/booking";
import {
  findAppointmentByFeedbackTokenHash,
  findFeedbackForAppointment,
  insertFeedback,
  readRetentionSettingValues,
} from "@/lib/data/retention";
import { formatDateLongInZone } from "@/lib/datetime";
import { serviceError, type ServiceResult } from "./errors";
import { hashFeedbackToken, isFeedbackTokenFormat } from "./feedback-token";
import { enqueueComplaintAlerts } from "./retention";
import { shopTimeZone } from "./automation-message";

/**
 * Private feedback (Phase 7 T3, A15/A16).
 *
 * The A15 message carries a private link with a random token; only its digest
 * is stored. This service resolves the token to the visit (never a customer
 * session), shows a minimal public page and records a 1-5 rating plus an
 * optional comment in `feedback`.
 *
 * A low rating (<= 3) enqueues the A16 owner/desk alert from the submit path,
 * only when the feedback row was actually inserted: a resubmit is answered with
 * the existing state and never re-alerts. The customer sees the SAME Google
 * review link as everyone else, whatever they rated - never filtered, never
 * rewarded (docs/SPEC.md §7).
 *
 * `now` is an input so the page and submit are testable with a fake clock.
 */

export interface FeedbackPageContext {
  appointmentId: string;
  /** First name only: the page needs a friendly address, not full identity. */
  firstName: string;
  /** "Wednesday 10 December 2026", shop zone. */
  visitDate: string;
  alreadySubmitted: boolean;
  /** The one Google review link, or null when the owner has not set it. */
  googleReviewUrl: string | null;
}

function invalidLink(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "FEEDBACK_LINK_INVALID",
      "This feedback link is invalid or has expired.",
      404,
    ),
  };
}

function internalError(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}

/** The owner-configured Google review link, shared by every customer. */
async function googleReviewUrl(): Promise<string | null> {
  const rows = await readRetentionSettingValues(["google_review_url"]);

  return rows.status === "ok" ? parseMessageUrl(rows.data.get("google_review_url")) : null;
}

function firstNameOf(fullName: string): string {
  const [first] = fullName.trim().split(/\s+/);

  return first !== undefined && first.length > 0 ? first : "there";
}

/**
 * Resolves a feedback token for the page. An unknown, malformed or
 * non-completed visit is the same 404 - the link is not an oracle for whether
 * an appointment exists.
 */
export async function getFeedbackPage(
  token: string,
): Promise<ServiceResult<FeedbackPageContext>> {
  if (!isFeedbackTokenFormat(token)) {
    return invalidLink();
  }

  const appointment = await findAppointmentByFeedbackTokenHash(hashFeedbackToken(token));

  if (appointment.status === "error") {
    return internalError();
  }

  if (appointment.data === null || appointment.data.status !== "completed") {
    return invalidLink();
  }

  const [customer, existing, timeZone, reviewUrl] = await Promise.all([
    findCustomerById(appointment.data.customerId),
    findFeedbackForAppointment(appointment.data.id),
    shopTimeZone(),
    googleReviewUrl(),
  ]);

  if (customer.status === "error" || existing.status === "error") {
    return internalError();
  }

  if (customer.data === null) {
    return invalidLink();
  }

  return {
    status: "ok",
    data: {
      appointmentId: appointment.data.id,
      firstName: firstNameOf(customer.data.fullName),
      visitDate: formatDateLongInZone(
        appointment.data.completedAt ?? appointment.data.startsAt,
        timeZone,
      ),
      alreadySubmitted: existing.data !== null,
      googleReviewUrl: reviewUrl,
    },
  };
}

export interface SubmitFeedbackInput {
  token: string;
  rating: number;
  comment?: string;
}

export interface SubmittedFeedback {
  thankYou: true;
  /** True when this visit already had feedback; nothing new was written. */
  alreadySubmitted: boolean;
  googleReviewUrl: string | null;
}

/**
 * Records the rating once per visit. The unique appointment_id makes a retry
 * or a double submit idempotent, and the A16 alert only fires for the insert
 * that won.
 */
export async function submitFeedback(
  input: SubmitFeedbackInput,
  now: Date = new Date(),
): Promise<ServiceResult<SubmittedFeedback>> {
  if (!isFeedbackTokenFormat(input.token)) {
    return invalidLink();
  }

  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "Choose a rating from 1 to 5.", 400),
    };
  }

  const comment = input.comment?.trim() ?? "";

  if (comment.length > MAX_FEEDBACK_COMMENT_LENGTH) {
    return {
      status: "error",
      error: serviceError(
        "VALIDATION_ERROR",
        `Keep the comment under ${MAX_FEEDBACK_COMMENT_LENGTH} characters.`,
        400,
      ),
    };
  }

  const appointment = await findAppointmentByFeedbackTokenHash(hashFeedbackToken(input.token));

  if (appointment.status === "error") {
    return internalError();
  }

  if (appointment.data === null || appointment.data.status !== "completed") {
    return invalidLink();
  }

  const [customer, reviewUrl] = await Promise.all([
    findCustomerById(appointment.data.customerId),
    googleReviewUrl(),
  ]);

  if (customer.status === "error") {
    return internalError();
  }

  const inserted = await insertFeedback({
    appointmentId: appointment.data.id,
    customerId: appointment.data.customerId,
    rating: input.rating,
    comment: comment.length === 0 ? null : comment,
  });

  if (inserted.status === "error") {
    return internalError();
  }

  if (inserted.data.inserted && isLowRating(input.rating)) {
    // Best effort: the feedback is already recorded, so a failed alert must
    // not fail the customer's submit. The audit log records the failure.
    await enqueueComplaintAlerts({
      feedbackId: inserted.data.feedback.id,
      appointmentId: appointment.data.id,
      customerName: customer.data?.fullName ?? "customer",
      rating: input.rating,
      comment: comment.length === 0 ? null : comment,
      now,
    });
  }

  return {
    status: "ok",
    data: {
      thankYou: true,
      alreadySubmitted: !inserted.data.inserted,
      googleReviewUrl: reviewUrl,
    },
  };
}
