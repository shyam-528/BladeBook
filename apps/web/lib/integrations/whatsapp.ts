/**
 * WhatsApp Cloud API notifier (Phase 5 T2).
 *
 * Sends approved template messages over `fetch`, no SDK dependency. Payload
 * shape checked against the official docs (2026-12-17):
 *
 * - POST https://graph.facebook.com/{version}/{phone-number-id}/messages
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages
 * - Template send payload (name, language.code, body parameters):
 *   https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
 *
 * ## Safety
 *
 * - The bearer token is held in the closure, never logged and never part of an
 *   error. Provider text is redacted defensively before it is returned.
 * - A free-text fallback is impossible: without an approved template name the
 *   send fails permanently. The body text is only used locally (delivery log
 *   and preview), never sent as a WhatsApp text message.
 * - Parameters follow `templateVariables` order exactly, all-or-nothing, so a
 *   missing value can never shift the remaining parameters into the wrong
 *   placeholders.
 * - A timeout or network error is `uncertain`, not retryable: the provider may
 *   already have accepted the message.
 */

import { orderedTemplateValues } from "@/lib/automation/templates";
import {
  asRecord,
  asString,
  fetchWithTimeout,
  parseJsonBody,
  redactSecret,
  truncate,
} from "./http";
import type {
  NotificationRequest,
  Notifier,
  NotifierSendResult,
  TextMessageRequest,
  TextReplier,
} from "./notifier";

export const WHATSAPP_API_BASE_URL = "https://graph.facebook.com";
/** Current Graph API version used by the template docs at implementation time. */
export const WHATSAPP_API_VERSION = "v23.0";

/** Documented maximum for a free-form text body (official text-message docs). */
export const MAX_WHATSAPP_TEXT_LENGTH = 4096;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_TEMPLATE_LANGUAGE = "en";

export interface WhatsAppNotifierConfig {
  token: string;
  phoneNumberId: string;
  /** Override for tests or a future API version bump. */
  apiVersion?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * The WhatsApp ID for a stored recipient: digits only, country code included.
 * Returns null for anything that is not a plausible phone number.
 */
export function normalizeWhatsAppRecipient(recipient: string): string | null {
  const digits = recipient.replace(/\D/g, "");

  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

interface ProviderError {
  message?: string;
  code?: string;
}

/** Meta's error object: `{ error: { message, type, code, ... } }`. */
function readProviderError(text: string): ProviderError {
  const body = asRecord(parseJsonBody(text));
  const error = asRecord(body?.error);
  const rawCode = error?.code;
  const code =
    typeof rawCode === "string"
      ? rawCode
      : typeof rawCode === "number"
        ? String(rawCode)
        : undefined;

  return {
    ...(asString(error?.message) === undefined ? {} : { message: asString(error?.message) }),
    ...(code === undefined ? {} : { code }),
  };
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

export function createWhatsAppNotifier(config: WhatsAppNotifierConfig): Notifier {
  const token = config.token.trim();
  const phoneNumberId = config.phoneNumberId.trim();

  if (token.length === 0 || phoneNumberId.length === 0) {
    throw new Error("WhatsApp needs WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID.");
  }

  const baseUrl = (config.baseUrl ?? WHATSAPP_API_BASE_URL).replace(/\/+$/, "");
  const apiVersion = config.apiVersion ?? WHATSAPP_API_VERSION;
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${baseUrl}/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

  return {
    channels: ["whatsapp"] as const,

    async send(request: NotificationRequest): Promise<NotifierSendResult> {
      if (request.channel !== "whatsapp") {
        return {
          status: "failed",
          retryable: false,
          code: "channel_not_configured",
          error: "This notifier only sends WhatsApp messages.",
        };
      }

      const to = normalizeWhatsAppRecipient(request.recipient);

      if (to === null) {
        return {
          status: "failed",
          retryable: false,
          code: "invalid_recipient",
          error: "The recipient is not a valid WhatsApp number.",
        };
      }

      const templateName = request.providerTemplateName?.trim() ?? "";

      if (templateName.length === 0) {
        return {
          status: "failed",
          retryable: false,
          code: "template_incomplete",
          error: "The WhatsApp template name is not configured.",
        };
      }

      const parameters = orderedTemplateValues(request.templateVariables ?? [], request.variables);

      if (parameters.status === "error") {
        return {
          status: "failed",
          retryable: false,
          code: "template_incomplete",
          error: `The WhatsApp template is missing parameters: ${parameters.missing.join(", ")}.`,
        };
      }

      const language = request.language?.trim() || DEFAULT_TEMPLATE_LANGUAGE;
      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: {
          name: templateName,
          language: { code: language },
          ...(parameters.values.length === 0
            ? {}
            : {
                components: [
                  {
                    type: "body",
                    parameters: parameters.values.map((text) => ({ type: "text", text })),
                  },
                ],
              }),
        },
      };

      const outcome = await fetchWithTimeout({
        fetchImpl,
        url,
        timeoutMs,
        init: {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(payload),
        },
      });

      if (outcome.status === "timeout") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "The WhatsApp request timed out; the message may have been sent.",
        };
      }

      if (outcome.status === "network_error") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "Could not reach WhatsApp; the message may have been sent.",
        };
      }

      if (!outcome.response.ok) {
        const provider = readProviderError(outcome.text);
        const message = truncate(redactSecret(provider.message ?? "", token));
        const detail = `WhatsApp returned HTTP ${outcome.response.status}${
          message.length === 0 ? "" : `: ${message}`
        }`;

        return mapHttpFailure(outcome.response.status, detail, provider.code);
      }

      const body = asRecord(parseJsonBody(outcome.text));
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const messageId = asString(asRecord(messages[0])?.id);

      if (messageId === undefined) {
        return {
          status: "uncertain",
          code: "invalid_response",
          error: "WhatsApp accepted the request but returned no message id.",
        };
      }

      return { status: "sent", providerMessageId: messageId };
    },
  };
}

/**
 * Free-form text replies for the A11 bot (Phase 7 T1).
 *
 * WhatsApp only allows a plain text message inside the 24-hour customer
 * service window that a user message opens; outside it only approved
 * templates work. The caller (the bot service) owns that window check - this
 * adapter sends what it is given and maps the provider's answer like the
 * template notifier does. Payload shape checked against the official docs
 * (2026-12-23):
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages
 */
export function createWhatsAppTextReplier(config: WhatsAppNotifierConfig): TextReplier {
  const token = config.token.trim();
  const phoneNumberId = config.phoneNumberId.trim();

  if (token.length === 0 || phoneNumberId.length === 0) {
    throw new Error("WhatsApp needs WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID.");
  }

  const baseUrl = (config.baseUrl ?? WHATSAPP_API_BASE_URL).replace(/\/+$/, "");
  const apiVersion = config.apiVersion ?? WHATSAPP_API_VERSION;
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${baseUrl}/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

  return {
    channels: ["whatsapp"] as const,

    async sendText(request: TextMessageRequest): Promise<NotifierSendResult> {
      const to = normalizeWhatsAppRecipient(request.recipient);

      if (to === null) {
        return {
          status: "failed",
          retryable: false,
          code: "invalid_recipient",
          error: "The recipient is not a valid WhatsApp number.",
        };
      }

      const body = request.body.trim();

      if (body.length === 0 || body.length > MAX_WHATSAPP_TEXT_LENGTH) {
        return {
          status: "failed",
          retryable: false,
          code: "provider_rejected",
          error: `A WhatsApp text must be 1 to ${MAX_WHATSAPP_TEXT_LENGTH} characters.`,
        };
      }

      const outcome = await fetchWithTimeout({
        fetchImpl,
        url,
        timeoutMs,
        init: {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to,
            type: "text",
            text: { preview_url: false, body },
          }),
        },
      });

      if (outcome.status === "timeout") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "The WhatsApp request timed out; the message may have been sent.",
        };
      }

      if (outcome.status === "network_error") {
        return {
          status: "uncertain",
          code: "network_error",
          error: "Could not reach WhatsApp; the message may have been sent.",
        };
      }

      if (!outcome.response.ok) {
        const provider = readProviderError(outcome.text);
        const message = truncate(redactSecret(provider.message ?? "", token));
        const detail = `WhatsApp returned HTTP ${outcome.response.status}${
          message.length === 0 ? "" : `: ${message}`
        }`;

        return mapHttpFailure(outcome.response.status, detail, provider.code);
      }

      const parsed = asRecord(parseJsonBody(outcome.text));
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
      const messageId = asString(asRecord(messages[0])?.id);

      if (messageId === undefined) {
        return {
          status: "uncertain",
          code: "invalid_response",
          error: "WhatsApp accepted the request but returned no message id.",
        };
      }

      return { status: "sent", providerMessageId: messageId };
    },
  };
}
