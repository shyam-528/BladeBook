/**
 * Notifier boundary (Phase 3 T3, extended in Phase 5 T1).
 *
 * Every outbound customer message goes through this interface so the worker
 * never talks to a provider directly and tests swap in a fake. Phase 5 T1 only
 * ships the fake; the real WhatsApp/SMS/email adapters are T2.
 *
 * Development never messages a real number (docs/SPEC.md §8): the fake logs in
 * development and fails closed in production, where no real adapter exists yet.
 */

export interface OtpMessage {
  mobile: string;
  code: string;
}

export async function sendOtpMessage(message: OtpMessage): Promise<void> {
  if (process.env.NODE_ENV !== "development") {
    return;
  }

  // Development only: the fake sender stands in for WhatsApp/SMS.
  console.info(`[fake-notifier] OTP for ${maskMobile(message.mobile)}: ${message.code}`);
}

/** Keeps the full number out of development logs. */
export function maskMobile(mobile: string): string {
  return mobile.length <= 4 ? "****" : `${"*".repeat(mobile.length - 4)}${mobile.slice(-4)}`;
}

/** Mirrors the database `message_channel` enum. */
export type NotificationChannel = "whatsapp" | "sms" | "email";

/** One message for the notifier to deliver. */
export interface NotificationRequest {
  channel: NotificationChannel;
  recipient: string;
  /** Template code, for provider template mapping and logs. */
  templateCode: string;
  /** Rendered plain-text body. */
  body: string;
  /** The values used to render the body (provider template parameters). */
  variables: Record<string, unknown>;
  /**
   * Stable key for this message (the outbox dedupe key). A provider with
   * idempotent sends returns the first result for a repeated key; adapters
   * without provider-side idempotency must treat a repeat as an uncertain
   * outcome instead of sending again.
   */
  idempotencyKey: string;
}

/**
 * The provider's answer.
 *
 * - `sent`: the provider accepted the message; `providerMessageId` identifies it.
 * - `failed` + `retryable`: nothing was delivered and a retry may succeed
 *   (for example the provider rejected the request before accepting it).
 * - `failed` + not retryable: a permanent problem (bad recipient, no adapter).
 * - `uncertain`: the request may have been delivered (timeout, crash, network
 *   loss). Never retried automatically; a human or the provider's idempotency
 *   key must resolve it.
 */
export type NotifierSendResult =
  | { status: "sent"; providerMessageId: string }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "uncertain"; error: string };

export interface Notifier {
  /** Channels this notifier can actually deliver. Empty when unconfigured. */
  readonly channels: readonly NotificationChannel[];
  send(request: NotificationRequest): Promise<NotifierSendResult>;
}

export interface FakeNotifierOptions {
  /**
   * Defaults to NODE_ENV. Only "production" fails closed; every other value
   * behaves like development (logs, no network).
   */
  environment?: string;
  /** Where development lines go; defaults to console.info. */
  log?: (line: string) => void;
}

/**
 * The development notifier: no network, logs a masked line, and remembers
 * provider ids per idempotency key so a repeated send returns the first id
 * (the provider-idempotency model the worker's crash recovery relies on).
 *
 * In production it reports a permanent failure: the real adapters do not exist
 * yet, and pretending a message was sent would be worse than a visible failed
 * delivery.
 */
export function createFakeNotifier(options: FakeNotifierOptions = {}): Notifier {
  const environment = options.environment ?? process.env.NODE_ENV ?? "development";
  const log = options.log ?? ((line: string) => console.info(line));
  const providerIds = new Map<string, string>();
  let counter = 0;

  return {
    channels: environment === "production" ? [] : ["whatsapp", "sms", "email"],
    async send(request: NotificationRequest): Promise<NotifierSendResult> {
      if (environment === "production") {
        return {
          status: "failed",
          retryable: false,
          error: "No messaging adapter is configured.",
        };
      }

      const existing = providerIds.get(request.idempotencyKey);

      if (existing !== undefined) {
        return { status: "sent", providerMessageId: existing };
      }

      counter += 1;
      const providerMessageId = `fake-${counter}`;
      providerIds.set(request.idempotencyKey, providerMessageId);

      log(
        `[fake-notifier] ${request.channel} to ${maskMobile(request.recipient)} (${request.templateCode}): ${request.body}`,
      );

      return { status: "sent", providerMessageId };
    },
  };
}
