/**
 * Deterministic fake payment provider (Phase 4, T1).
 *
 * Used in development and tests when no Razorpay keys exist, and by the unit
 * tests of every payment flow. It never touches the network.
 *
 * ## Determinism
 *
 * Ids come from an instance counter (`fake_plink_1`, `fake_pay_1`, ...), so a
 * fresh instance always produces the same sequence. State lives in memory for
 * the lifetime of the instance only. Record timestamps come from a fake clock
 * that starts at a fixed instant (or `options.now`) and only moves when a test
 * calls `setNow`, so the reconciliation lists are deterministic too.
 *
 * ## Reconciliation lists
 *
 * `listPaymentsForDay` and `listRefundsForDay` return the records created in
 * the window, oldest first, exactly like the Razorpay adapter's paginated
 * lists. They are read-only: nothing in a list ever changes fake state.
 *
 * ## Signatures
 *
 * The fake signs exactly like Razorpay, with development-only constants:
 * webhooks use HMAC-SHA256 hex over the raw body with `FAKE_WEBHOOK_SECRET`;
 * payment-link callbacks sign `linkId|referenceId|status|paymentId` with
 * `FAKE_KEY_SECRET`. Both are deliberately fake values, never real secrets,
 * and can be overridden per instance. `signFakeWebhookBody` and
 * `signFakePaymentLinkCallback` let a dev server or a test produce a valid
 * signature.
 *
 * ## Idempotency
 *
 * Reusing an idempotency key for the same request returns the first result;
 * reusing it for a different amount is rejected, mirroring the provider.
 */

import { hmacSha256Hex, safeEqualHex } from "./signature";
import {
  PAYMENT_CURRENCY,
  PaymentProviderError,
  type CreateOrderInput,
  type CreatePaymentLinkInput,
  type GetPaymentStatusInput,
  type PaymentLinkCallbackInput,
  type PaymentLinkResult,
  type PaymentLinkStatus,
  type PaymentOrderResult,
  type PaymentProvider,
  type PaymentStatusResult,
  type ProviderListWindow,
  type ProviderPaymentRecord,
  type ProviderPaymentStatus,
  type ProviderRefundRecord,
  type RefundInput,
  type RefundResult,
  type WebhookSignatureInput,
} from "./types";

/** Development-only webhook signing secret. Never use in production. */
export const FAKE_WEBHOOK_SECRET = "bladebook-fake-webhook-secret";
/** Development-only API key secret for payment-link callbacks. */
export const FAKE_KEY_SECRET = "bladebook-fake-key-secret";
/** Default fake clock: 1 Jan 2026, 00:00 UTC. */
export const FAKE_EPOCH_MS = Date.UTC(2026, 0, 1);

export interface FakePaymentProviderOptions {
  webhookSecret?: string;
  keySecret?: string;
  /** Starting instant of the fake clock for created records. */
  now?: Date;
}

interface FakeLink {
  id: string;
  shortUrl: string;
  referenceId: string;
  amountPaise: number;
  status: PaymentLinkStatus;
  paymentId: string | null;
}

interface FakeOrder {
  id: string;
  receipt: string;
  amountPaise: number;
  status: "created" | "attempted" | "paid";
}

interface FakePayment {
  id: string;
  linkId: string | null;
  orderId: string | null;
  amountPaise: number;
  refundedPaise: number;
  createdAt: string;
}

interface FakeRefund {
  paymentId: string;
  amountPaise: number;
  result: RefundResult;
  createdAt: string;
}

/** HMAC-SHA256 hex of a raw webhook body, as Razorpay would sign it. */
export function signFakeWebhookBody(rawBody: string, secret: string = FAKE_WEBHOOK_SECRET): string {
  return hmacSha256Hex(rawBody, secret);
}

/** HMAC-SHA256 hex of a payment-link callback, as Razorpay would sign it. */
export function signFakePaymentLinkCallback(
  input: Omit<PaymentLinkCallbackInput, "signature">,
  secret: string = FAKE_KEY_SECRET,
): string {
  return hmacSha256Hex(
    [
      input.paymentLinkId,
      input.paymentLinkReferenceId,
      input.paymentLinkStatus,
      input.paymentId,
    ].join("|"),
    secret,
  );
}

function assertAmount(amountPaise: number): void {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new PaymentProviderError(
      "invalid_amount",
      "amountPaise must be a positive integer number of paise",
    );
  }
}

function assertKey(idempotencyKey: string): string {
  const key = idempotencyKey.trim();

  if (key.length === 0) {
    throw new PaymentProviderError("invalid_request", "idempotencyKey is required");
  }

  return key;
}

function linkStatus(link: FakeLink): ProviderPaymentStatus {
  switch (link.status) {
    case "paid":
    case "partially_paid":
      return "captured";
    case "created":
      return "created";
    case "cancelled":
    case "expired":
      return "cancelled";
    case "unknown":
      return "unknown";
  }
}

function assertWindow(window: ProviderListWindow): void {
  const from = window.from.getTime();
  const to = window.to.getTime();

  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new PaymentProviderError("invalid_request", "The list window is not a valid range");
  }
}

function inWindow(iso: string, window: ProviderListWindow): boolean {
  const time = Date.parse(iso);

  return time >= window.from.getTime() && time < window.to.getTime();
}

/** The status a payment reports given how much of it was refunded. */
function paymentStatusValue(payment: FakePayment): ProviderPaymentStatus {
  return payment.refundedPaise === 0
    ? "captured"
    : payment.refundedPaise >= payment.amountPaise
      ? "refunded"
      : "partially_refunded";
}

export class FakePaymentProvider implements PaymentProvider {
  readonly name = "fake" as const;

  private readonly webhookSecret: string;
  private readonly keySecret: string;
  private clockMs: number;
  private sequence = 0;
  private readonly links = new Map<string, FakeLink>();
  private readonly linkByKey = new Map<string, { amountPaise: number; link: FakeLink }>();
  private readonly orders = new Map<string, FakeOrder>();
  private readonly orderByKey = new Map<string, { amountPaise: number; order: FakeOrder }>();
  private readonly payments = new Map<string, FakePayment>();
  private readonly refunds = new Map<string, FakeRefund>();

  constructor(options: FakePaymentProviderOptions = {}) {
    this.webhookSecret = options.webhookSecret ?? FAKE_WEBHOOK_SECRET;
    this.keySecret = options.keySecret ?? FAKE_KEY_SECRET;
    const startMs = options.now?.getTime() ?? FAKE_EPOCH_MS;

    this.clockMs = Number.isFinite(startMs) ? startMs : FAKE_EPOCH_MS;
  }

  private nextId(prefix: string): string {
    this.sequence += 1;

    return `${prefix}_${this.sequence}`;
  }

  private nowIso(): string {
    return new Date(this.clockMs).toISOString();
  }

  /** Moves the fake clock; records created afterwards use the new instant. */
  setNow(now: Date): void {
    if (Number.isFinite(now.getTime())) {
      this.clockMs = now.getTime();
    }
  }

  async createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLinkResult> {
    assertAmount(input.amountPaise);
    const key = assertKey(input.idempotencyKey);
    const existing = this.linkByKey.get(key);

    if (existing !== undefined) {
      if (existing.amountPaise !== input.amountPaise) {
        throw new PaymentProviderError(
          "invalid_request",
          "idempotency key reused with a different amount",
        );
      }

      return this.linkResult(existing.link);
    }

    const id = this.nextId("fake_plink");
    const link: FakeLink = {
      id,
      shortUrl: `https://fake-payments.invalid/pay/${id}`,
      referenceId: key,
      amountPaise: input.amountPaise,
      status: "created",
      paymentId: null,
    };

    this.links.set(id, link);
    this.linkByKey.set(key, { amountPaise: input.amountPaise, link });

    return this.linkResult(link);
  }

  async createOrder(input: CreateOrderInput): Promise<PaymentOrderResult> {
    assertAmount(input.amountPaise);
    const key = assertKey(input.idempotencyKey);
    const existing = this.orderByKey.get(key);

    if (existing !== undefined) {
      if (existing.amountPaise !== input.amountPaise) {
        throw new PaymentProviderError(
          "invalid_request",
          "idempotency key reused with a different amount",
        );
      }

      return this.orderResult(existing.order);
    }

    const order: FakeOrder = {
      id: this.nextId("fake_order"),
      receipt: key,
      amountPaise: input.amountPaise,
      status: "created",
    };

    this.orders.set(order.id, order);
    this.orderByKey.set(key, { amountPaise: input.amountPaise, order });

    return this.orderResult(order);
  }

  async getPaymentStatus(input: GetPaymentStatusInput): Promise<PaymentStatusResult> {
    if (input.providerPaymentId !== undefined) {
      const payment = this.payments.get(input.providerPaymentId);

      if (payment === undefined) {
        throw new PaymentProviderError("invalid_request", "unknown fake payment id");
      }

      return this.paymentStatus(payment);
    }

    if (input.providerLinkId !== undefined) {
      const link = this.links.get(input.providerLinkId);

      if (link === undefined) {
        throw new PaymentProviderError("invalid_request", "unknown fake payment link id");
      }

      return {
        status: linkStatus(link),
        providerStatus: link.status,
        amountPaise: link.amountPaise,
        amountRefundedPaise: 0,
        currency: PAYMENT_CURRENCY,
        providerLinkId: link.id,
        ...(link.paymentId === null ? {} : { providerPaymentId: link.paymentId }),
      };
    }

    if (input.providerOrderId !== undefined) {
      const order = this.orders.get(input.providerOrderId);

      if (order === undefined) {
        throw new PaymentProviderError("invalid_request", "unknown fake order id");
      }

      return {
        status: order.status === "paid" ? "captured" : "created",
        providerStatus: order.status,
        amountPaise: order.amountPaise,
        amountRefundedPaise: 0,
        currency: PAYMENT_CURRENCY,
        providerOrderId: order.id,
      };
    }

    throw new PaymentProviderError(
      "invalid_request",
      "one of providerPaymentId, providerLinkId or providerOrderId is required",
    );
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    assertAmount(input.amountPaise);
    const key = assertKey(input.idempotencyKey);
    const existing = this.refunds.get(key);

    if (existing !== undefined) {
      if (
        existing.paymentId !== input.providerPaymentId ||
        existing.amountPaise !== input.amountPaise
      ) {
        throw new PaymentProviderError(
          "invalid_request",
          "idempotency key reused with a different refund request",
        );
      }

      return existing.result;
    }

    const payment = this.payments.get(input.providerPaymentId);

    if (payment === undefined) {
      throw new PaymentProviderError("invalid_request", "unknown fake payment id");
    }

    const remaining = payment.amountPaise - payment.refundedPaise;

    if (input.amountPaise > remaining) {
      throw new PaymentProviderError(
        "invalid_amount",
        "refund amount exceeds the unrefunded amount",
      );
    }

    payment.refundedPaise += input.amountPaise;

    const result: RefundResult = {
      provider: this.name,
      providerRefundId: this.nextId("fake_rfnd"),
      status: "processed",
      amountPaise: input.amountPaise,
      currency: PAYMENT_CURRENCY,
    };

    this.refunds.set(key, {
      paymentId: input.providerPaymentId,
      amountPaise: input.amountPaise,
      result,
      createdAt: this.nowIso(),
    });

    return result;
  }

  async listPaymentsForDay(window: ProviderListWindow): Promise<ProviderPaymentRecord[]> {
    assertWindow(window);

    return [...this.payments.values()]
      .filter((payment) => inWindow(payment.createdAt, window))
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
      )
      .map((payment) => {
        const status = paymentStatusValue(payment);

        return {
          providerPaymentId: payment.id,
          amountPaise: payment.amountPaise,
          amountRefundedPaise: payment.refundedPaise,
          status,
          providerStatus: status,
          createdAt: payment.createdAt,
          currency: PAYMENT_CURRENCY,
          ...(payment.linkId === null ? {} : { linkId: payment.linkId }),
          ...(payment.orderId === null ? {} : { orderId: payment.orderId }),
        };
      });
  }

  async listRefundsForDay(window: ProviderListWindow): Promise<ProviderRefundRecord[]> {
    assertWindow(window);

    return [...this.refunds.values()]
      .filter((refund) => inWindow(refund.createdAt, window))
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.result.providerRefundId.localeCompare(right.result.providerRefundId),
      )
      .map((refund) => ({
        providerRefundId: refund.result.providerRefundId,
        providerPaymentId: refund.paymentId,
        amountPaise: refund.amountPaise,
        status: refund.result.status,
        providerStatus: refund.result.status,
        createdAt: refund.createdAt,
        currency: PAYMENT_CURRENCY,
      }));
  }

  verifyWebhookSignature(input: WebhookSignatureInput): boolean {
    // Fail closed like the Razorpay adapter: an empty secret must never make
    // an HMAC with the empty key count as valid.
    if (this.webhookSecret.length === 0) {
      return false;
    }

    return safeEqualHex(hmacSha256Hex(input.rawBody, this.webhookSecret), input.signature);
  }

  verifyPaymentLinkCallback(input: PaymentLinkCallbackInput): boolean {
    if (this.keySecret.length === 0) {
      return false;
    }

    const payload = [
      input.paymentLinkId,
      input.paymentLinkReferenceId,
      input.paymentLinkStatus,
      input.paymentId,
    ].join("|");

    return safeEqualHex(hmacSha256Hex(payload, this.keySecret), input.signature);
  }

  // -------------------------------------------------------------------------
  // Test helpers (not part of PaymentProvider)
  // -------------------------------------------------------------------------

  /** Simulates a customer paying a link. Returns the fake payment id. */
  markPaymentLinkPaid(linkId: string, paymentId?: string): string {
    const link = this.links.get(linkId);

    if (link === undefined) {
      throw new PaymentProviderError("invalid_request", "unknown fake payment link id");
    }

    if (link.status === "paid") {
      return link.paymentId ?? "";
    }

    const id = paymentId ?? this.nextId("fake_pay");

    this.payments.set(id, {
      id,
      linkId: link.id,
      orderId: null,
      amountPaise: link.amountPaise,
      refundedPaise: 0,
      createdAt: this.nowIso(),
    });
    link.status = "paid";
    link.paymentId = id;

    return id;
  }

  /** All links created so far, in creation order. */
  createdLinks(): PaymentLinkResult[] {
    return [...this.links.values()].map((link) => this.linkResult(link));
  }

  private linkResult(link: FakeLink): PaymentLinkResult {
    return {
      provider: this.name,
      providerLinkId: link.id,
      shortUrl: link.shortUrl,
      status: link.status,
      amountPaise: link.amountPaise,
      currency: PAYMENT_CURRENCY,
    };
  }

  private orderResult(order: FakeOrder): PaymentOrderResult {
    return {
      provider: this.name,
      providerOrderId: order.id,
      status: order.status,
      amountPaise: order.amountPaise,
      currency: PAYMENT_CURRENCY,
    };
  }

  private paymentStatus(payment: FakePayment): PaymentStatusResult {
    const status = paymentStatusValue(payment);

    return {
      status,
      providerStatus: status,
      amountPaise: payment.amountPaise,
      amountRefundedPaise: payment.refundedPaise,
      currency: PAYMENT_CURRENCY,
      providerPaymentId: payment.id,
      ...(payment.linkId === null ? {} : { providerLinkId: payment.linkId }),
      ...(payment.orderId === null ? {} : { providerOrderId: payment.orderId }),
    };
  }
}
