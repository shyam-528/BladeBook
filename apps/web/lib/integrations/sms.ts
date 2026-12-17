/**
 * SMS boundary (Phase 5 T2).
 *
 * docs/SPEC.md §3 names a DLT-registered SMS fallback, but DLT registration is
 * not set up for this shop (docs/SHOP.md has no registered sender), so no SMS
 * provider exists and none is selected. This module keeps the shape honest:
 *
 * - `SmsAdapter` is the interface a real DLT-registered provider will implement.
 * - `createUnconfiguredSmsNotifier` is the only implementation: it declares no
 *   channels and fails every send with SMS_NOT_CONFIGURED, so the worker's
 *   fallback path records "not configured" instead of silently dropping an
 *   essential message.
 *
 * SMS is never a primary channel: lib/automation/channels.ts routes it only as
 * an essential fallback, and only when an adapter exists.
 */

import type { Notifier, NotifierSendResult } from "./notifier";

export const SMS_NOT_CONFIGURED = "SMS_NOT_CONFIGURED";

export interface SmsMessage {
  /** E.164 or normalised Indian mobile. */
  to: string;
  body: string;
  idempotencyKey: string;
}

export type SmsSendResult =
  | { status: "sent"; providerMessageId: string }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "uncertain"; error: string };

/**
 * What a DLT-registered SMS provider must implement.
 *
 * `idempotencyKey` is the outbox dedupe key: a provider without native
 * idempotency must treat a repeated key as an uncertain outcome, never resend.
 */
export interface SmsAdapter {
  readonly name: string;
  send(message: SmsMessage): Promise<SmsSendResult>;
}

/**
 * The honest stub: no DLT registration, no provider, no pretend send. Its
 * empty channel list also keeps SMS out of channel routing.
 */
export function createUnconfiguredSmsNotifier(): Notifier {
  return {
    channels: [],
    async send(): Promise<NotifierSendResult> {
      return {
        status: "failed",
        retryable: false,
        code: "sms_not_configured",
        error:
          "SMS_NOT_CONFIGURED: DLT registration is not set up, so no SMS can be sent.",
      };
    },
  };
}
