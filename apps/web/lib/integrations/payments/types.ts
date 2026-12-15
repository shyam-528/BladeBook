/**
 * The payment provider boundary (Phase 4, T1).
 *
 * Razorpay sits behind this interface (docs/SPEC.md §3), so the domain and the
 * API routes never import Razorpay types. The fake provider in `fake.ts` and
 * the Razorpay adapter in `razorpay.ts` both implement `PaymentProvider`.
 *
 * ## Money
 *
 * Every amount is an integer number of paise (`amountPaise`) and the currency
 * is always INR. No provider call accepts rupees, a float or a formatted price.
 *
 * ## Idempotency
 *
 * Every money-moving call takes a caller-generated `idempotencyKey`. The
 * adapters pass it to the provider where the provider supports it (Razorpay
 * `receipt`/`reference_id` and `X-Refund-Idempotency`), so a retried request
 * after a timeout can never charge or refund twice (docs/SPEC.md §2 rule 5).
 *
 * ## Status authority
 *
 * `getPaymentStatus` reports what the provider says. It never confirms a
 * booking by itself: only a signature-verified webhook does that
 * (docs/SPEC.md §2 rule 6).
 *
 * ## Secrets
 *
 * Implementations never log or return key ids, key secrets, card numbers,
 * UPI ids or raw provider responses.
 */

export const PAYMENT_CURRENCY = "INR" as const;

export type PaymentCurrency = typeof PAYMENT_CURRENCY;

export type PaymentProviderName = "razorpay" | "fake";

/** What the money is for; mirrors the database `payment_purpose` enum. */
export type ProviderPaymentPurpose = "deposit" | "full" | "balance" | "product" | "other";

/** Customer details a payment link may show or pre-fill. */
export interface PaymentCustomer {
  name?: string;
  /** E.164 or normalised Indian mobile, e.g. +919876543210. */
  mobile?: string;
  email?: string;
}

export interface CreatePaymentLinkInput {
  amountPaise: number;
  purpose: ProviderPaymentPurpose;
  /**
   * Unique per payment attempt. Reusing it must return the same link rather
   * than create a second one (Razorpay treats `reference_id` as unique).
   */
  idempotencyKey: string;
  description: string;
  customer?: PaymentCustomer;
  /** When the link stops accepting money. */
  expireBy?: Date;
  /** Where Razorpay redirects the browser after payment (never trusted). */
  callbackUrl?: string;
  /** Free-form provider metadata; never secrets or card data. */
  notes?: Record<string, string>;
}

export type PaymentLinkStatus =
  "created" | "paid" | "partially_paid" | "cancelled" | "expired" | "unknown";

export interface PaymentLinkResult {
  provider: PaymentProviderName;
  providerLinkId: string;
  /** Hosted payment page URL to send to the customer. */
  shortUrl: string;
  status: PaymentLinkStatus;
  amountPaise: number;
  currency: PaymentCurrency;
}

export interface CreateOrderInput {
  amountPaise: number;
  purpose: ProviderPaymentPurpose;
  /** Unique per order; Razorpay treats `receipt` as an idempotency key. */
  idempotencyKey: string;
  notes?: Record<string, string>;
}

export type PaymentOrderStatus = "created" | "attempted" | "paid";

export interface PaymentOrderResult {
  provider: PaymentProviderName;
  providerOrderId: string;
  status: PaymentOrderStatus;
  amountPaise: number;
  currency: PaymentCurrency;
}

/** At least one provider identifier must be given. */
export interface GetPaymentStatusInput {
  providerPaymentId?: string;
  providerOrderId?: string;
  providerLinkId?: string;
}

/** Normalised status across providers; `unknown` is a provider value we do not map. */
export type ProviderPaymentStatus =
  | "created"
  | "pending"
  | "authorized"
  | "captured"
  | "failed"
  | "refunded"
  | "partially_refunded"
  | "cancelled"
  | "unknown";

export type ProviderPaymentMethod =
  "upi" | "card" | "netbanking" | "wallet" | "emi" | "paylater" | "other";

export interface PaymentStatusResult {
  status: ProviderPaymentStatus;
  /** The provider's own status string, kept for the audit trail. */
  providerStatus: string;
  amountPaise: number;
  amountRefundedPaise: number;
  currency: PaymentCurrency;
  providerPaymentId?: string;
  providerOrderId?: string;
  providerLinkId?: string;
  method?: ProviderPaymentMethod;
  /** ISO instant, when the provider reports one. */
  capturedAt?: string;
  failureReason?: string;
}

export interface RefundInput {
  /** The provider payment id (`pay_...`), never an internal id. */
  providerPaymentId: string;
  amountPaise: number;
  /** Passed to the provider's refund idempotency mechanism. */
  idempotencyKey: string;
  reason?: string;
  notes?: Record<string, string>;
}

export type ProviderRefundStatus = "pending" | "processed" | "failed";

export interface RefundResult {
  provider: PaymentProviderName;
  providerRefundId: string;
  status: ProviderRefundStatus;
  amountPaise: number;
  currency: PaymentCurrency;
}

export interface WebhookSignatureInput {
  /**
   * The exact request body as received, as text. Never a parsed object:
   * re-serialising JSON changes the bytes and breaks the HMAC.
   */
  rawBody: string;
  /** The signature header value, or null when it is missing. */
  signature: string | null;
}

/** Query parameters Razorpay appends to a payment link callback URL. */
export interface PaymentLinkCallbackInput {
  paymentLinkId: string;
  paymentLinkReferenceId: string;
  paymentLinkStatus: string;
  paymentId: string;
  signature: string | null;
}

export interface PaymentProvider {
  readonly name: PaymentProviderName;

  /** Creates a hosted payment link (the Phase 4 flow: deposit or full). */
  createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLinkResult>;

  /** Creates an order for Razorpay Checkout, when a link is not wanted. */
  createOrder(input: CreateOrderInput): Promise<PaymentOrderResult>;

  /** Reads the provider's current view of a payment, order or link. */
  getPaymentStatus(input: GetPaymentStatusInput): Promise<PaymentStatusResult>;

  /** Refunds a captured payment, idempotently. */
  refund(input: RefundInput): Promise<RefundResult>;

  /**
   * True only when the HMAC over the raw body matches the signature header in
   * constant time. Missing configuration or a missing header returns false.
   */
  verifyWebhookSignature(input: WebhookSignatureInput): boolean;

  /**
   * True only when the payment-link callback query parameters are signed by
   * the provider. The browser redirect is never trusted for money; this only
   * decides whether to show a success page.
   */
  verifyPaymentLinkCallback(input: PaymentLinkCallbackInput): boolean;
}

export type PaymentProviderErrorCode =
  | "not_configured"
  | "invalid_request"
  | "invalid_amount"
  | "http_error"
  | "network_error"
  | "invalid_response";

/**
 * A provider failure with a typed code. The message only contains what the
 * provider said about the error, never credentials, headers or card data.
 */
export class PaymentProviderError extends Error {
  readonly code: PaymentProviderErrorCode;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  readonly retryable: boolean;

  constructor(
    code: PaymentProviderErrorCode,
    message: string,
    options: {
      httpStatus?: number;
      providerCode?: string;
      retryable?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "PaymentProviderError";
    this.code = code;
    this.httpStatus = options.httpStatus;
    this.providerCode = options.providerCode;
    this.retryable = options.retryable ?? false;
  }
}

/** Narrows an unknown value to a PaymentProviderError. */
export function isPaymentProviderError(value: unknown): value is PaymentProviderError {
  return value instanceof PaymentProviderError;
}
