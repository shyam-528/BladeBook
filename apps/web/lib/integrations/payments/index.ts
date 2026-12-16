/**
 * Payment provider selection (Phase 4, T1).
 *
 * - Razorpay when `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are both set.
 * - The deterministic fake in development and tests when they are missing
 *   (docs/SPEC.md §8: development uses test keys and a fake provider).
 * - A clear error otherwise, including production: a live site must never
 *   silently fall back to a fake that accepts every payment.
 *
 * `RAZORPAY_WEBHOOK_SECRET` is separate: without it Razorpay can be used to
 * create links, but `verifyWebhookSignature` fails closed, so no payment can
 * ever be confirmed. The webhook route (T3) rejects such deliveries.
 *
 * The environment is read at call time, like `lib/server/session-token.ts`, so
 * tests can stub it. This module is server-only: it may hold key secrets.
 */

import { FakePaymentProvider } from "./fake";
import { createRazorpayProvider } from "./razorpay";
import type { PaymentProvider } from "./types";

export interface PaymentProviderEnv {
  NODE_ENV?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
}

/**
 * The fake is process-wide in development/test, so state survives between
 * requests the way the real provider's does.
 */
let cachedFake: FakePaymentProvider | null = null;

/**
 * The provider for this environment. Throws when Razorpay is not configured
 * outside development/test; never returns the fake in production.
 *
 * In development and tests a single fake instance is reused for the process,
 * so a payment link created by one request is still visible to the next
 * (idempotency behaves like the real provider). Tests that need a clean fake
 * construct `new FakePaymentProvider()` directly.
 */
export function selectPaymentProvider(env: PaymentProviderEnv = process.env): PaymentProvider {
  const keyId = (env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET ?? "").trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET ?? "").trim();

  if (keyId.length > 0 && keySecret.length > 0) {
    return createRazorpayProvider({
      keyId,
      keySecret,
      ...(webhookSecret.length === 0 ? {} : { webhookSecret }),
    });
  }

  if (env.NODE_ENV === "production") {
    throw new Error(
      "Payments are not configured: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET (and RAZORPAY_WEBHOOK_SECRET for webhook confirmation).",
    );
  }

  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") {
    cachedFake ??= new FakePaymentProvider();

    return cachedFake;
  }

  // An unknown environment is treated as production: never fall back to a
  // fake that would accept payments.
  throw new Error(
    `Payments are not configured for NODE_ENV=${env.NODE_ENV ?? "(unset)"}: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.`,
  );
}

export { FakePaymentProvider, FAKE_KEY_SECRET, FAKE_WEBHOOK_SECRET } from "./fake";
export { createRazorpayProvider, RAZORPAY_API_BASE_URL } from "./razorpay";
export type {
  CreateOrderInput,
  CreatePaymentLinkInput,
  GetPaymentStatusInput,
  PaymentLinkCallbackInput,
  PaymentLinkResult,
  PaymentProvider,
  PaymentStatusResult,
  ProviderListWindow,
  ProviderPaymentRecord,
  ProviderRefundRecord,
  RefundInput,
  RefundResult,
  WebhookSignatureInput,
} from "./types";
export { PaymentProviderError, isPaymentProviderError } from "./types";
