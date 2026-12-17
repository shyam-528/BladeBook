/**
 * Email notifier over the Resend API (Phase 5 T2).
 *
 * POST https://api.resend.com/emails with `Authorization: Bearer`, `from`,
 * `to`, `subject` and `text` (or `html`). Checked against the official docs
 * (2026-12-17):
 * https://resend.com/docs/api-reference/emails/send-email
 *
 * ## Safety
 *
 * - The API key is held in the closure and never logged or returned; provider
 *   text is redacted defensively.
 * - The recipient must already be an email address on the record. This adapter
 *   never invents one and never turns a phone number into an address.
 * - `from` is the shop's verified sender (RESEND_FROM_EMAIL); creation fails
 *   without it rather than sending from a made-up address.
 * - The outbox dedupe key is sent as `Idempotency-Key` (Resend deduplicates for
 *   24 hours), so a retried request does not send the email twice.
 * - A timeout or network error is `uncertain`: the email may have been sent.
 */

import { createHash } from "node:crypto";
import {
  asRecord,
  asString,
  fetchWithTimeout,
  parseJsonBody,
  redactSecret,
  truncate,
} from "./http";
import type { NotificationRequest, Notifier, NotifierSendResult } from "./notifier";

export const RESEND_API_BASE_URL = "https://api.resend.com";

const DEFAULT_TIMEOUT_MS = 15_000;
/** Resend's documented maximum Idempotency-Key length. */
const MAX_IDEMPOTENCY_KEY_LENGTH = 256;

const EMAIL_ADDRESS = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;

export interface EmailNotifierConfig {
  apiKey: string;
  /** Verified sender, for example `BladeBook <bookings@shop.example>`. */
  from: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** A plain email address, or null when the stored recipient is not one. */
export function normalizeEmailRecipient(recipient: string): string | null {
  const value = recipient.trim();

  return EMAIL_ADDRESS.test(value) ? value : null;
}

/**
 * Resend caps the key at 256 characters; a longer dedupe key is hashed so a
 * retry still maps to the same value.
 */
export function resendIdempotencyKey(idempotencyKey: string): string {
  return idempotencyKey.length <= MAX_IDEMPOTENCY_KEY_LENGTH
    ? idempotencyKey
    : createHash("sha256").update(idempotencyKey).digest("hex");
}

function mapHttpFailure(status: number, detail: string, providerCode?: string): NotifierSendResult {
  const base = { status: "failed" as const, error: detail, providerCode };

  if (status === 401 || status === 403) {
    return { ...base, retryable: false, code: "provider_auth" };
  }

  if (status === 429) {
    return { ...base, retryable: true, code: "rate_limited" };
  }

  if (status >= 500 || status === 408) {
    return { ...base, retryable: true, code: "provider_unavailable" };
  }

  return { ...base, retryable: false, code: "provider_rejected" };
}

export function createEmailNotifier(config: EmailNotifierConfig): Notifier {
  const apiKey = config.apiKey.trim();
  const from = config.from.trim();

  if (apiKey.length === 0 || from.length === 0) {
    throw new Error("Email needs RESEND_API_KEY and RESEND_FROM_EMAIL.");
  }

  if (!from.includes("@") || /[\r\n]/.test(from)) {
    throw new Error("RESEND_FROM_EMAIL is not a valid sender address.");
  }

  const baseUrl = (config.baseUrl ?? RESEND_API_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${baseUrl}/emails`;

  return {
    channels: ["email"] as const,

    async send(request: NotificationRequest): Promise<NotifierSendResult> {
      if (request.channel !== "email") {
        return {
          status: "failed",
          retryable: false,
          code: "channel_not_configured",
          error: "This notifier only sends email.",
        };
      }

      const to = normalizeEmailRecipient(request.recipient);

      if (to === null) {
        return {
          status: "failed",
          retryable: false,
          code: "invalid_recipient",
          error: "The recipient is not a valid email address.",
        };
      }

      const subject = request.subject?.trim() ?? "";

      if (subject.length === 0) {
        return {
          status: "failed",
          retryable: false,
          code: "template_incomplete",
          error: "The email subject is not configured.",
        };
      }

      if (request.body.trim().length === 0) {
        return {
          status: "failed",
          retryable: false,
          code: "template_incomplete",
          error: "The email body is empty.",
        };
      }

      const outcome = await fetchWithTimeout({
        fetchImpl,
        url,
        timeoutMs,
        init: {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            accept: "application/json",
            "idempotency-key": resendIdempotencyKey(request.idempotencyKey),
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject,
            text: request.body,
          }),
        },
      });

      if (outcome.status === "timeout") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "The email request timed out; the message may have been sent.",
        };
      }

      if (outcome.status === "network_error") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "Could not reach the email provider; the message may have been sent.",
        };
      }

      if (!outcome.response.ok) {
        const body = asRecord(parseJsonBody(outcome.text));
        const message = truncate(redactSecret(asString(body?.message) ?? "", apiKey));
        const providerCode = asString(body?.name);
        const detail = `The email provider returned HTTP ${outcome.response.status}${
          message.length === 0 ? "" : `: ${message}`
        }`;

        return mapHttpFailure(outcome.response.status, detail, providerCode);
      }

      const body = asRecord(parseJsonBody(outcome.text));
      const id = asString(body?.id);

      if (id === undefined) {
        return {
          status: "uncertain",
          code: "invalid_response",
          error: "The email provider accepted the request but returned no id.",
        };
      }

      return { status: "sent", providerMessageId: id };
    },
  };
}
