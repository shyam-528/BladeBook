/**
 * Notifier boundary (Phase 3 T3, extended in Phase 5 T1/T2).
 *
 * Every outbound customer message goes through this interface so the worker
 * never talks to a provider directly and tests swap in a fake. The fake lives
 * here; the WhatsApp, email and SMS adapters live beside it and are selected by
 * lib/integrations/notifier-factory.ts.
 *
 * Development never messages a real number (docs/SPEC.md §8): the fake logs in
 * development and the factory never builds a real adapter there. A
 * production-like environment with no configured adapter gets the closed
 * notifier, which fails every send visibly.
 */

export interface OtpMessage {
  mobile: string;
  code: string;
}

// Transactional OTP delivery needs its own approved provider and template.
// A configured reminder or marketing channel cannot deliver login codes.
export function otpDeliveryAvailable(): boolean {
  return process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
}

export async function sendOtpMessage(message: OtpMessage): Promise<void> {
  if (!otpDeliveryAvailable()) throw new Error("OTP delivery unavailable");
  if (process.env.NODE_ENV === "development") {
    console.info(`[fake-notifier] OTP for ${maskMobile(message.mobile)}`);
  }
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
  /**
   * The provider's approved template name (WhatsApp). Without it a template
   * channel cannot send and fails permanently instead of sending free text.
   */
  providerTemplateName?: string;
  /**
   * Placeholder names in the order the provider template expects its body
   * parameters (message_templates.variables). Values come from `variables`.
   */
  templateVariables?: readonly string[];
  /** Template locale, for example "en" or "ta". */
  language?: string;
  /** Email subject; the worker passes the template name. */
  subject?: string;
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
 * Why an adapter could not send, in a form the delivery log and the owner can
 * read without provider knowledge. Optional so older callers and tests keep
 * working.
 */
export type NotifierFailureCode =
  | "not_configured"
  | "channel_not_configured"
  | "invalid_recipient"
  | "template_incomplete"
  | "provider_auth"
  | "provider_rejected"
  | "rate_limited"
  | "provider_unavailable"
  | "network_error"
  | "invalid_response"
  | "sms_not_configured";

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
  | {
      status: "failed";
      error: string;
      retryable: boolean;
      code?: NotifierFailureCode;
      /** The provider's own error code, when it returned one. */
      providerCode?: string;
    }
  | { status: "uncertain"; error: string; code?: NotifierFailureCode };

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

      // Dev diagnostics only: channel, template code, recipient suffix and
      // status. Never the rendered body or variables - A1's body carries a
      // raw manage-token calendar URL, and bodies carry customer detail.
      log(
        `[fake-notifier] ${request.channel} to ${maskMobile(request.recipient)} (${request.templateCode}) status=sent`,
      );

      return { status: "sent", providerMessageId };
    },
  };
}

/**
 * One notifier over several adapters (Phase 5 T2): each request goes to the
 * first adapter that declares its channel. Channels are the deduplicated union,
 * so the worker and channel routing see exactly what can be delivered.
 *
 * The composite adds no retry or fallback of its own; a request for a channel
 * no adapter declares fails permanently with `channel_not_configured`.
 */
export function createCompositeNotifier(adapters: readonly Notifier[]): Notifier {
  const channels: NotificationChannel[] = [];

  for (const adapter of adapters) {
    for (const channel of adapter.channels) {
      if (!channels.includes(channel)) {
        channels.push(channel);
      }
    }
  }

  return {
    channels,
    async send(request: NotificationRequest): Promise<NotifierSendResult> {
      const adapter = adapters.find((candidate) => candidate.channels.includes(request.channel));

      if (adapter === undefined) {
        return {
          status: "failed",
          retryable: false,
          code: "channel_not_configured",
          error: `No adapter is configured for ${request.channel}.`,
        };
      }

      return adapter.send(request);
    },
  };
}

/**
 * The fail-closed notifier: no channels, and every send is a permanent
 * failure. Used when a production-like environment has no adapter configured;
 * it never pretends a message was sent and never falls back to the fake.
 */
export function createClosedNotifier(error = "No messaging adapter is configured."): Notifier {
  return {
    channels: [],
    async send(): Promise<NotifierSendResult> {
      return { status: "failed", retryable: false, code: "not_configured", error };
    },
  };
}

/**
 * A free-form text reply (Phase 7 T1).
 *
 * The outbox sends approved templates; the A11 bot answers inside the 24-hour
 * customer service window, where WhatsApp allows plain text. This is the small
 * separate boundary for those replies, shaped like Notifier so the fake and
 * the real adapter stay interchangeable.
 */
export interface TextMessageRequest {
  recipient: string;
  body: string;
  /**
   * Stable per inbound message and reply number. The fake remembers it; the
   * real adapter has no provider-side idempotency, so a repeat is treated as
   * an uncertain outcome instead of sending twice.
   */
  idempotencyKey: string;
}

export interface TextReplier {
  /** Channels this replier can actually deliver text on. */
  readonly channels: readonly NotificationChannel[];
  sendText(request: TextMessageRequest): Promise<NotifierSendResult>;
}

/**
 * The development text replier: no network, a masked log line, and remembered
 * provider ids per idempotency key. It never logs the body (it can carry names,
 * dates and links). In production it fails permanently instead.
 */
export function createFakeTextReplier(options: FakeNotifierOptions = {}): TextReplier {
  const environment = options.environment ?? process.env.NODE_ENV ?? "development";
  const log = options.log ?? ((line: string) => console.info(line));
  const providerIds = new Map<string, string>();
  let counter = 0;

  return {
    channels: environment === "production" ? [] : ["whatsapp"],
    async sendText(request: TextMessageRequest): Promise<NotifierSendResult> {
      if (environment === "production") {
        return {
          status: "failed",
          retryable: false,
          error: "No text messaging adapter is configured.",
        };
      }

      const existing = providerIds.get(request.idempotencyKey);

      if (existing !== undefined) {
        return { status: "sent", providerMessageId: existing };
      }

      counter += 1;
      const providerMessageId = `fake-text-${counter}`;
      providerIds.set(request.idempotencyKey, providerMessageId);

      log(
        `[fake-notifier] whatsapp text to ${maskMobile(request.recipient)} (${request.body.length} chars) status=sent`,
      );

      return { status: "sent", providerMessageId };
    },
  };
}

/** The fail-closed text replier: no channels, every reply fails visibly. */
export function createClosedTextReplier(
  error = "No text messaging adapter is configured.",
): TextReplier {
  return {
    channels: [],
    async sendText(): Promise<NotifierSendResult> {
      return { status: "failed", retryable: false, code: "not_configured", error };
    },
  };
}
