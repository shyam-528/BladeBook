import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  isWithinServiceWindow,
  parseWhatsAppEvent,
  type InboundUserPreference,
  type InboundWhatsAppMessage,
  type InboundWhatsAppStatus,
} from "@/lib/automation/whatsapp-inbound";
import { recordProviderStatus } from "@/lib/data/delivery";
import {
  insertWebhookEvent,
  updateWebhookEventStatus,
  type WebhookEventRecord,
  type WebhookEventStatus,
} from "@/lib/data/webhooks";
import type { NotifierSendResult, TextReplier } from "@/lib/integrations/notifier";
import { selectTextReplier } from "@/lib/integrations/notifier-factory";
import { revokeMarketingConsent } from "@/lib/server/marketing-opt-out";
import { normalizeIndianMobile } from "@/lib/server/validation";
import { handleInboundWhatsAppText, type BotReply } from "@/lib/server/whatsapp-bot";

/**
 * Inbound WhatsApp webhook (Phase 7 T1).
 *
 * ## Order of operations
 *
 * 1. Verify `X-Hub-Signature-256`: HMAC-SHA256 of the **raw** body with
 *    `WHATSAPP_APP_SECRET`, constant time. Forged, tampered or unsigned
 *    deliveries are rejected before anything is parsed and never touch the
 *    database. A missing app secret is a 503 (fail closed), not a bypass.
 * 2. Parse the JSON (only after verification) and flatten it into individual
 *    messages, statuses and marketing preferences.
 * 3. Record each item in `webhook_events`, unique on `(provider, event_id)`:
 *    the WhatsApp message id for an inbound message, `<wamid>:<status>` for a
 *    delivery status, and a timestamp-based id for a user preference. Meta
 *    retries deliveries for up to 7 days (official docs, 2026-12-23), so a
 *    duplicate whose first delivery succeeded is a no-op 200.
 * 4. Process:
 *    - inbound messages -> STOP (consent) or the A11 bot;
 *    - statuses -> `delivery_events`, matched by the wamid the worker stored
 *      when it sent the message;
 *    - `user_preferences` stop -> revoke marketing consent (resume is ignored:
 *      a platform preference is not the shop's marketing opt-in).
 *
 * ## Status codes
 *
 * - 200: handled, duplicate, ignored or a permanently failed item (recorded).
 * - 400: the signed body is not valid JSON.
 * - 401: missing or invalid signature (nothing written).
 * - 503: retryable failure (database down, app secret missing), so Meta
 *   delivers again.
 *
 * No IP rate limiting is applied: Meta's signature is the authentication and
 * its retries must not be throttled away. The bot itself is throttled per phone
 * number.
 */

export const WHATSAPP_PROVIDER = "whatsapp" as const;

export interface WhatsAppWebhookResult {
  status: number;
  body: {
    data?: Record<string, unknown>;
    error?: { code: string; message: string };
  };
}

function okResult(data: Record<string, unknown>): WhatsAppWebhookResult {
  return { status: 200, body: { data } };
}

function errorResult(status: number, code: string, message: string): WhatsAppWebhookResult {
  return { status, body: { error: { code, message } } };
}

/**
 * Constant-time comparison of two secrets, hashed first so neither length nor
 * content leaks.
 */
export function secretsMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * HMAC-SHA256 of the raw request body with the Meta app secret, compared in
 * constant time with `sha256=<hex>` from `X-Hub-Signature-256`.
 */
export function verifyWhatsAppSignature(input: {
  rawBody: string;
  signature: string | null;
  appSecret: string;
}): boolean {
  const secret = input.appSecret.trim();
  const signature = (input.signature ?? "").trim();

  if (secret.length === 0 || signature.length === 0) {
    return false;
  }

  const match = /^sha256=([0-9a-f]{64})$/i.exec(signature);

  if (match === null) {
    return false;
  }

  const expected = createHmac("sha256", secret).update(input.rawBody, "utf8").digest();
  const actual = Buffer.from(match[1] ?? "", "hex");

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export type ChallengeResult =
  { status: 200; challenge: string } | { status: 403 } | { status: 503 };

/**
 * The GET verification handshake: `hub.mode=subscribe`, a matching
 * `hub.verify_token` and a challenge to echo. Anything else is refused.
 */
export function verifyWebhookChallenge(input: {
  mode: string | null;
  token: string | null;
  challenge: string | null;
  expectedToken: string;
}): ChallengeResult {
  const expected = input.expectedToken.trim();

  if (expected.length === 0) {
    return { status: 503 };
  }

  if (
    input.mode !== "subscribe" ||
    input.token === null ||
    input.challenge === null ||
    !secretsMatch(input.token, expected)
  ) {
    return { status: 403 };
  }

  return { status: 200, challenge: input.challenge };
}

export interface WhatsAppWebhookDeps {
  /** Tests inject a fake; production selects the WhatsApp adapter. */
  textReplier?: TextReplier;
}

export interface WhatsAppWebhookInput {
  rawBody: string;
  signature: string | null;
  now: Date;
  deps?: WhatsAppWebhookDeps;
}

/**
 * Verifies, records and processes one WhatsApp webhook delivery.
 * Never throws: every outcome is a status and a JSON body.
 */
export async function handleWhatsAppWebhook(
  input: WhatsAppWebhookInput,
): Promise<WhatsAppWebhookResult> {
  const appSecret = (process.env.WHATSAPP_APP_SECRET ?? "").trim();

  if (appSecret.length === 0) {
    return errorResult(
      503,
      "WHATSAPP_UNAVAILABLE",
      "WhatsApp is not configured. The event was not processed.",
    );
  }

  if (
    !verifyWhatsAppSignature({
      rawBody: input.rawBody,
      signature: input.signature,
      appSecret,
    })
  ) {
    return errorResult(401, "INVALID_SIGNATURE", "The webhook signature is invalid.");
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return errorResult(400, "VALIDATION_ERROR", "The webhook body is not valid JSON.");
  }

  const items = buildItems(parseWhatsAppEvent(parsed));

  if (items.length === 0) {
    // Unknown payload shapes are acknowledged so Meta stops retrying them.
    return okResult({ status: "ignored", reason: "no supported events" });
  }

  const replier = input.deps?.textReplier ?? selectTextReplier();
  let needsRetry = false;
  let processed = 0;
  let ignored = 0;
  let duplicates = 0;

  for (const item of items) {
    const recorded = await insertWebhookEvent({
      provider: WHATSAPP_PROVIDER,
      eventId: item.eventId,
      eventType: item.eventType,
      payload: item.payload,
      signatureVerified: true,
    });

    if (recorded.status === "error") {
      return errorResult(
        503,
        "INTERNAL_ERROR",
        "The event could not be recorded; it will be retried.",
      );
    }

    const stored: WebhookEventRecord = recorded.data.event;

    if (!recorded.data.inserted && isFinal(stored.status)) {
      duplicates += 1;
      continue;
    }

    const outcome = await processItem(item, { now: input.now, replier });

    if (outcome.kind === "retry") {
      needsRetry = true;
    }

    const updated = await updateWebhookEventStatus(stored.id, {
      status:
        outcome.kind === "retry" ? "failed" : outcome.kind === "ignored" ? "ignored" : "processed",
      error: outcome.reason ?? null,
      ...(outcome.kind === "processed" || outcome.kind === "ignored"
        ? { processedAt: input.now.toISOString() }
        : {}),
    });

    if (updated.status === "error") {
      // A retry-worthy item must be retried; for a handled item, acknowledging
      // is safer than causing a duplicate reply.
      continue;
    }

    if (outcome.kind === "ignored") {
      ignored += 1;
    } else if (outcome.kind === "processed") {
      processed += 1;
    }
  }

  if (needsRetry) {
    return errorResult(
      503,
      "WHATSAPP_UNAVAILABLE",
      "The event could not be fully processed; it will be retried.",
    );
  }

  return okResult({ status: "processed", processed, ignored, duplicates });
}

function isFinal(status: WebhookEventStatus): boolean {
  return status === "processed" || status === "ignored";
}

// ---------------------------------------------------------------------------
// Flattening
// ---------------------------------------------------------------------------

type WebhookItem =
  | {
      kind: "message";
      eventId: string;
      eventType: string;
      payload: Record<string, unknown>;
      message: InboundWhatsAppMessage;
    }
  | {
      kind: "status";
      eventId: string;
      eventType: string;
      payload: Record<string, unknown>;
      status: InboundWhatsAppStatus;
    }
  | {
      kind: "user_preference";
      eventId: string;
      eventType: string;
      payload: Record<string, unknown>;
      preference: InboundUserPreference;
    };

/**
 * One webhook_events row per provider item. Payloads are deliberately compact:
 * the stored copy keeps ids, types and timestamps, never the customer's text
 * or phone number (the bot's outbox handoff keeps the text it needs).
 */
function buildItems(event: ReturnType<typeof parseWhatsAppEvent>): WebhookItem[] {
  const items: WebhookItem[] = [];

  for (const message of event.messages) {
    items.push({
      kind: "message",
      eventId: message.id,
      eventType: `message.${message.type}`,
      payload: {
        field: "messages",
        messageId: message.id,
        type: message.type,
        timestamp: message.timestamp,
        hasText: message.text !== null,
      },
      message,
    });
  }

  for (const status of event.statuses) {
    items.push({
      kind: "status",
      eventId: `${status.id}:${status.status}`,
      eventType: "status",
      payload: {
        field: "messages",
        statusId: status.id,
        status: status.status,
        timestamp: status.timestamp,
        errorCode: status.errorCode,
      },
      status,
    });
  }

  for (const preference of event.userPreferences) {
    const userKey =
      preference.waId === null
        ? "anon"
        : createHash("sha256").update(preference.waId, "utf8").digest("hex").slice(0, 24);

    items.push({
      kind: "user_preference",
      eventId: `pref:${preference.category}:${preference.value}:${preference.timestamp ?? "unknown"}:${userKey}`,
      eventType: "user_preferences",
      payload: {
        field: "user_preferences",
        category: preference.category,
        value: preference.value,
        timestamp: preference.timestamp,
      },
      preference,
    });
  }

  return items;
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

type ItemOutcome =
  { kind: "processed" | "ignored"; reason?: string } | { kind: "retry"; reason: string };

interface ProcessContext {
  now: Date;
  replier: TextReplier;
}

async function processItem(item: WebhookItem, context: ProcessContext): Promise<ItemOutcome> {
  switch (item.kind) {
    case "message":
      return processMessage(item.message, context);
    case "status":
      return processStatus(item.status, context.now);
    case "user_preference":
      return processUserPreference(item.preference, context.now);
  }
}

async function processMessage(
  message: InboundWhatsAppMessage,
  context: ProcessContext,
): Promise<ItemOutcome> {
  const mobile = normalizeIndianMobile(message.from);

  if (mobile === null) {
    return { kind: "ignored", reason: "unsupported_sender" };
  }

  const receivedAt = message.timestamp === null ? context.now : new Date(message.timestamp * 1000);
  let replyIndex = 0;

  const reply: BotReply = async (text): Promise<NotifierSendResult> => {
    replyIndex += 1;

    return context.replier.sendText({
      recipient: mobile,
      body: text,
      // One key per inbound message and reply: a redelivered webhook is
      // de-duplicated before it reaches here, and the fake uses this to avoid
      // a double send if it ever does.
      idempotencyKey: `${message.id}:${replyIndex}`,
    });
  };

  const outcome = await handleInboundWhatsAppText(
    {
      phone: message.from,
      messageId: message.id,
      text: message.text,
      messageType: message.type,
      profileName: message.profileName,
      receivedAt,
      now: context.now,
      canReply: isWithinServiceWindow(receivedAt, context.now),
    },
    reply,
  );

  switch (outcome.status) {
    case "replied":
      return { kind: "processed" };
    case "handled":
      return outcome.replyFailed
        ? { kind: "processed", reason: "reply_failed" }
        : { kind: "processed" };
    case "ignored":
      return { kind: "ignored", reason: outcome.reason };
    case "retry":
      return { kind: "retry", reason: outcome.reason };
  }
}

async function processStatus(status: InboundWhatsAppStatus, now: Date): Promise<ItemOutcome> {
  const occurredAt = status.timestamp === null ? now : new Date(status.timestamp * 1000);
  const recorded = await recordProviderStatus({
    providerEventId: `${status.id}:${status.status}`,
    providerMessageId: status.id,
    status: status.status,
    occurredAtIso: occurredAt.toISOString(),
    // No recipient number in the log; only the provider's own detail.
    payload: {
      ...(status.errorCode === null ? {} : { errorCode: status.errorCode }),
    },
  });

  if (recorded.status === "error") {
    return { kind: "retry", reason: "delivery_status_unavailable" };
  }

  switch (recorded.data) {
    case "recorded":
    case "duplicate":
      return { kind: "processed" };
    case "unmatched":
      // Not one of our sends (or the send row is gone): acknowledged, not stored.
      return { kind: "ignored", reason: "unknown_message_id" };
  }
}

async function processUserPreference(
  preference: InboundUserPreference,
  now: Date,
): Promise<ItemOutcome> {
  if (preference.category !== "marketing_messages") {
    return { kind: "ignored", reason: "unsupported_category" };
  }

  if (preference.value !== "stop") {
    // "resume" is the platform preference, not the shop's opt-in: marketing
    // stays off until the customer opts in again themselves.
    return { kind: "ignored", reason: "resume_requires_opt_in" };
  }

  if (preference.waId === null) {
    return { kind: "ignored", reason: "no_sender" };
  }

  const mobile = normalizeIndianMobile(preference.waId);

  if (mobile === null) {
    return { kind: "ignored", reason: "unsupported_sender" };
  }

  const revoked = await revokeMarketingConsent({
    mobile,
    source: "whatsapp_preference",
    now,
  });

  switch (revoked.status) {
    case "revoked":
      return { kind: "processed" };
    case "no_customer":
      return { kind: "ignored", reason: "no_customer" };
    case "retry":
      return { kind: "retry", reason: revoked.reason };
  }
}
