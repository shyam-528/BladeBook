/**
 * Razorpay payment adapter (Phase 4, T1).
 *
 * REST over `fetch` with HTTP Basic auth, no SDK dependency. Endpoints follow
 * the current official docs (checked 2026-12-15):
 *
 * - Orders:    POST /v1/orders, GET /v1/orders/:id
 *              https://razorpay.com/docs/api/orders/create/
 * - Links:     POST /v1/payment_links, GET /v1/payment_links/:id
 *              https://razorpay.com/docs/api/payments/payment-links/create-standard/
 * - Payments:  GET /v1/payments/:id, GET /v1/payments?from&to&count&skip
 *              https://razorpay.com/docs/api/payments/fetch-with-id/
 *              https://razorpay.com/docs/api/payments/fetch-all-payments/
 * - Refunds:   POST /v1/payments/:id/refund, GET /v1/refunds?from&to&count&skip
 *              https://razorpay.com/docs/api/refunds/create-normal/
 *              https://razorpay.com/docs/api/refunds/fetch-all/
 * - Webhooks:  HMAC-SHA256 hex of the raw body with the webhook secret
 *              https://razorpay.com/docs/webhooks/validate-test/
 * - Link callback: HMAC-SHA256 hex of
 *              `linkId|referenceId|status|paymentId` with the key secret
 *              https://razorpay.com/docs/payments/payment-links/apis/
 *
 * The SDK was not added: these are five plain JSON endpoints, and `fetch` +
 * `node:crypto` keep the dependency tree lean while the signature logic stays
 * visible and testable.
 *
 * ## Safety
 *
 * - The Basic auth header is built once and never logged, returned or put in
 *   an error message. Provider errors only carry the provider's own code and
 *   description.
 * - Card/UPI details are never read from a response: only ids, amounts,
 *   statuses and the payment method name are mapped.
 * - Amounts are validated as positive integer paise before any request.
 * - Idempotency: `receipt`/`reference_id` for orders and links, and the
 *   `X-Refund-Idempotency` header for refunds (Razorpay's documented limits:
 *   40 characters for references, 10+ characters of `[A-Za-z0-9_-]` for
 *   refunds). Longer or malformed keys are hashed deterministically, so a
 *   retry with the same key still maps to the same provider reference.
 */

import { createHash } from "node:crypto";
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
  type ProviderPaymentMethod,
  type ProviderPaymentRecord,
  type ProviderPaymentStatus,
  type ProviderRefundRecord,
  type ProviderRefundStatus,
  type RefundInput,
  type RefundResult,
  type WebhookSignatureInput,
} from "./types";

export const RAZORPAY_API_BASE_URL = "https://api.razorpay.com/v1";

/** Razorpay's documented maximum page size for the list endpoints. */
const LIST_PAGE_SIZE = 100;
/** Safety cap: 100 pages is 10,000 records for one day, far beyond a barber shop. */
const MAX_LIST_PAGES = 100;

/** Razorpay's documented maximum length for receipt/reference_id. */
const MAX_REFERENCE_LENGTH = 40;
/** Razorpay's documented refund idempotency key pattern. */
const REFUND_KEY_PATTERN = /^[A-Za-z0-9_-]{10,}$/;
const DEFAULT_TIMEOUT_MS = 15_000;

export interface RazorpayProviderConfig {
  keyId: string;
  keySecret: string;
  /** Required to verify webhooks; verification fails closed without it. */
  webhookSecret?: string;
  /** Override for tests; defaults to the live API base URL. */
  baseUrl?: string;
  /** Injected in tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function requireString(record: Record<string, unknown>, field: string): string {
  const value = asString(record[field]);

  if (value === undefined) {
    throw new PaymentProviderError(
      "invalid_response",
      `The payment provider response is missing ${field}`,
    );
  }

  return value;
}

function assertAmount(amountPaise: number): void {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new PaymentProviderError(
      "invalid_amount",
      "amountPaise must be a positive integer number of paise",
    );
  }
}

/**
 * A provider-safe reference derived from our idempotency key: passed through
 * when it already fits Razorpay's 40-character reference fields, otherwise a
 * deterministic SHA-256 prefix so retries still collide on the same value.
 */
export function razorpayReference(idempotencyKey: string): string {
  const key = idempotencyKey.trim();

  if (key.length === 0) {
    throw new PaymentProviderError("invalid_request", "idempotencyKey is required");
  }

  if (/^[A-Za-z0-9_-]{1,40}$/.test(key)) {
    return key;
  }

  return createHash("sha256").update(key).digest("hex").slice(0, MAX_REFERENCE_LENGTH);
}

/** A valid `X-Refund-Idempotency` value: the key itself or its SHA-256. */
export function razorpayRefundKey(idempotencyKey: string): string {
  const key = idempotencyKey.trim();

  if (key.length === 0) {
    throw new PaymentProviderError("invalid_request", "idempotencyKey is required");
  }

  return REFUND_KEY_PATTERN.test(key) ? key : createHash("sha256").update(key).digest("hex");
}

function mapLinkStatus(value: string): PaymentLinkStatus {
  switch (value) {
    case "created":
    case "paid":
    case "partially_paid":
    case "cancelled":
    case "expired":
      return value;
    default:
      return "unknown";
  }
}

/** Link-level status as a payment status; the raw value stays in providerStatus. */
function mapLinkPaymentStatus(value: string): ProviderPaymentStatus {
  switch (value) {
    case "paid":
    case "partially_paid":
      return "captured";
    case "created":
      return "created";
    case "cancelled":
    case "expired":
      return "cancelled";
    default:
      return "unknown";
  }
}

function mapPaymentMethod(value: string | undefined): ProviderPaymentMethod | undefined {
  switch (value) {
    case "upi":
    case "card":
    case "netbanking":
    case "wallet":
    case "emi":
    case "paylater":
      return value;
    case undefined:
      return undefined;
    default:
      return "other";
  }
}

function mapPaymentStatus(
  status: string,
  amountPaise: number,
  refundedPaise: number,
): ProviderPaymentStatus {
  switch (status) {
    case "created":
      return "created";
    case "authorized":
      return "authorized";
    case "captured":
      if (refundedPaise <= 0) {
        return "captured";
      }

      return refundedPaise >= amountPaise ? "refunded" : "partially_refunded";
    case "refunded":
      return "refunded";
    case "failed":
      return "failed";
    default:
      return "unknown";
  }
}

/** Keeps notes within Razorpay's documented limits (15 pairs, 256 chars each). */
function sanitizeNotes(
  notes: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (notes === undefined) {
    return undefined;
  }

  const entries = Object.entries(notes)
    .filter(([key, value]) => key.length > 0 && key.length <= 256 && value.length <= 256)
    .slice(0, 15);

  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** String-only notes from a provider entity; other value types are dropped. */
function mapNotes(value: unknown): Record<string, string> | undefined {
  const record = asRecord(value);

  if (record === null) {
    return undefined;
  }

  const entries = Object.entries(record).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );

  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** A UNIX timestamp in seconds (as every Razorpay entity sends it) as ISO UTC. */
function unixSecondsToIso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function mapRefundStatus(value: string): ProviderRefundStatus {
  return value === "processed" ? "processed" : value === "failed" ? "failed" : "pending";
}

/**
 * Maps one payment from `GET /v1/payments` (the list entity). Only ids,
 * amounts and statuses are read: never card, bank or UPI details.
 */
function mapListedPayment(record: Record<string, unknown>): ProviderPaymentRecord {
  const providerPaymentId = requireString(record, "id");
  const amountPaise = asNumber(record.amount);
  const createdAt = asNumber(record.created_at);

  if (amountPaise === undefined || createdAt === undefined) {
    throw new PaymentProviderError(
      "invalid_response",
      "A listed payment is missing its amount or creation time",
    );
  }

  const amountRefundedPaise = asNumber(record.amount_refunded) ?? 0;
  const providerStatus = asString(record.status) ?? "unknown";
  const orderId = asString(record.order_id);
  const linkId = asString(record.payment_link_id);
  const notes = mapNotes(record.notes);

  return {
    providerPaymentId,
    amountPaise,
    amountRefundedPaise,
    status: mapPaymentStatus(providerStatus, amountPaise, amountRefundedPaise),
    providerStatus,
    createdAt: unixSecondsToIso(createdAt),
    currency: PAYMENT_CURRENCY,
    ...(orderId === undefined ? {} : { orderId }),
    ...(linkId === undefined ? {} : { linkId }),
    ...(notes === undefined ? {} : { notes }),
  };
}

/** Maps one refund from `GET /v1/refunds`; `payment_id` is the parent payment. */
function mapListedRefund(record: Record<string, unknown>): ProviderRefundRecord {
  const providerRefundId = requireString(record, "id");
  const providerPaymentId = requireString(record, "payment_id");
  const amountPaise = asNumber(record.amount);
  const createdAt = asNumber(record.created_at);

  if (amountPaise === undefined || createdAt === undefined) {
    throw new PaymentProviderError(
      "invalid_response",
      "A listed refund is missing its amount or creation time",
    );
  }

  const providerStatus = asString(record.status) ?? "pending";

  return {
    providerRefundId,
    providerPaymentId,
    amountPaise,
    status: mapRefundStatus(providerStatus),
    providerStatus,
    createdAt: unixSecondsToIso(createdAt),
    currency: PAYMENT_CURRENCY,
  };
}

export function createRazorpayProvider(config: RazorpayProviderConfig): PaymentProvider {
  const keyId = config.keyId.trim();
  const keySecret = config.keySecret.trim();

  if (keyId.length === 0 || keySecret.length === 0) {
    throw new PaymentProviderError(
      "not_configured",
      "Razorpay needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET",
    );
  }

  const baseUrl = (config.baseUrl ?? RAZORPAY_API_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const webhookSecret = config.webhookSecret?.trim() ?? "";
  // Never logged, never part of an error.
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`, "utf8").toString("base64")}`;

  async function request(
    method: "GET" | "POST",
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    let text: string;

    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization,
          accept: "application/json",
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: controller.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new PaymentProviderError("network_error", "Could not reach the payment provider", {
        retryable: true,
        cause,
      });
    } finally {
      clearTimeout(timer);
    }

    let parsed: unknown = null;

    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const error = asRecord(asRecord(parsed)?.error);
      const description =
        asString(error?.description) ?? `The payment provider returned HTTP ${response.status}`;

      throw new PaymentProviderError("http_error", description, {
        httpStatus: response.status,
        providerCode: asString(error?.code),
        retryable: response.status >= 500 || response.status === 429,
      });
    }

    const record = asRecord(parsed);

    if (record === null) {
      throw new PaymentProviderError(
        "invalid_response",
        "The payment provider returned an unreadable response",
      );
    }

    return record;
  }

  /**
   * Reads every page of a list endpoint for the window.
   *
   * Razorpay pages with `count` (max 100) and `skip`; the loop stops at the
   * first short page. `to` is exclusive in our window, so the provider's
   * inclusive second filter ends one second before it. A provider that keeps
   * returning full pages past the cap is reported as an error rather than
   * silently truncated.
   */
  async function listAll(
    path: string,
    window: ProviderListWindow,
  ): Promise<Record<string, unknown>[]> {
    const fromMs = window.from.getTime();
    const toMs = window.to.getTime();

    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
      throw new PaymentProviderError("invalid_request", "The list window is not a valid range");
    }

    const from = Math.floor(fromMs / 1000);
    const to = Math.ceil(toMs / 1000) - 1;
    const items: Record<string, unknown>[] = [];

    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const record = await request(
        "GET",
        `${path}?from=${from}&to=${to}&count=${LIST_PAGE_SIZE}&skip=${page * LIST_PAGE_SIZE}`,
      );
      const pageItems = Array.isArray(record.items) ? record.items : [];

      for (const item of pageItems) {
        const entry = asRecord(item);

        if (entry !== null) {
          items.push(entry);
        }
      }

      if (pageItems.length < LIST_PAGE_SIZE) {
        return items;
      }
    }

    throw new PaymentProviderError(
      "invalid_response",
      "The payment provider returned more records than expected for one day",
    );
  }

  function verifyWebhookSignature(input: WebhookSignatureInput): boolean {
    if (webhookSecret.length === 0) {
      return false;
    }

    return safeEqualHex(hmacSha256Hex(input.rawBody, webhookSecret), input.signature);
  }

  function verifyPaymentLinkCallback(input: PaymentLinkCallbackInput): boolean {
    const payload = [
      input.paymentLinkId,
      input.paymentLinkReferenceId,
      input.paymentLinkStatus,
      input.paymentId,
    ].join("|");

    return safeEqualHex(hmacSha256Hex(payload, keySecret), input.signature);
  }

  return {
    name: "razorpay",

    async createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLinkResult> {
      assertAmount(input.amountPaise);

      const reference = razorpayReference(input.idempotencyKey);
      const notes = sanitizeNotes(input.notes);
      const customer =
        input.customer === undefined
          ? undefined
          : {
              ...(input.customer.name === undefined ? {} : { name: input.customer.name }),
              ...(input.customer.mobile === undefined ? {} : { contact: input.customer.mobile }),
              ...(input.customer.email === undefined ? {} : { email: input.customer.email }),
            };
      const expireBy =
        input.expireBy === undefined || Number.isNaN(input.expireBy.getTime())
          ? undefined
          : Math.floor(input.expireBy.getTime() / 1000);

      const record = await request("POST", "/payment_links", {
        body: {
          amount: input.amountPaise,
          currency: PAYMENT_CURRENCY,
          reference_id: reference,
          description: input.description.slice(0, 2048),
          // The shop's own automation sends messages, with consent.
          notify: { sms: false, email: false },
          reminder_enable: false,
          ...(customer === undefined ? {} : { customer }),
          ...(expireBy === undefined ? {} : { expire_by: expireBy }),
          ...(input.callbackUrl === undefined
            ? {}
            : { callback_url: input.callbackUrl, callback_method: "get" }),
          ...(notes === undefined ? {} : { notes }),
        },
      });

      return {
        provider: "razorpay",
        providerLinkId: requireString(record, "id"),
        shortUrl: requireString(record, "short_url"),
        status: mapLinkStatus(asString(record.status) ?? ""),
        amountPaise: asNumber(record.amount) ?? input.amountPaise,
        currency: PAYMENT_CURRENCY,
      };
    },

    async createOrder(input: CreateOrderInput): Promise<PaymentOrderResult> {
      assertAmount(input.amountPaise);

      const notes = sanitizeNotes(input.notes);
      const record = await request("POST", "/orders", {
        body: {
          amount: input.amountPaise,
          currency: PAYMENT_CURRENCY,
          receipt: razorpayReference(input.idempotencyKey),
          ...(notes === undefined ? {} : { notes }),
        },
      });
      const status = asString(record.status);

      return {
        provider: "razorpay",
        providerOrderId: requireString(record, "id"),
        status: status === "paid" ? "paid" : status === "attempted" ? "attempted" : "created",
        amountPaise: asNumber(record.amount) ?? input.amountPaise,
        currency: PAYMENT_CURRENCY,
      };
    },

    async getPaymentStatus(input: GetPaymentStatusInput): Promise<PaymentStatusResult> {
      if (input.providerPaymentId !== undefined) {
        const record = await request(
          "GET",
          `/payments/${encodeURIComponent(input.providerPaymentId)}`,
        );
        const amountPaise = asNumber(record.amount) ?? 0;
        const refundedPaise = asNumber(record.amount_refunded) ?? 0;
        const providerStatus = asString(record.status) ?? "unknown";
        const method = mapPaymentMethod(asString(record.method));

        return {
          status: mapPaymentStatus(providerStatus, amountPaise, refundedPaise),
          providerStatus,
          amountPaise,
          amountRefundedPaise: refundedPaise,
          currency: PAYMENT_CURRENCY,
          providerPaymentId: asString(record.id) ?? input.providerPaymentId,
          ...(asString(record.order_id) === undefined
            ? {}
            : { providerOrderId: asString(record.order_id) }),
          ...(method === undefined ? {} : { method }),
          ...(asString(record.error_description) === undefined
            ? {}
            : { failureReason: asString(record.error_description) }),
        };
      }

      if (input.providerLinkId !== undefined) {
        const record = await request(
          "GET",
          `/payment_links/${encodeURIComponent(input.providerLinkId)}`,
        );
        const providerStatus = asString(record.status) ?? "unknown";
        const payments = Array.isArray(record.payments) ? record.payments : [];
        const lastPayment = asRecord(payments[payments.length - 1]);

        return {
          status: mapLinkPaymentStatus(providerStatus),
          providerStatus,
          amountPaise: asNumber(record.amount) ?? 0,
          amountRefundedPaise: 0,
          currency: PAYMENT_CURRENCY,
          providerLinkId: asString(record.id) ?? input.providerLinkId,
          ...(asString(lastPayment?.payment_id) === undefined
            ? {}
            : { providerPaymentId: asString(lastPayment?.payment_id) }),
        };
      }

      if (input.providerOrderId !== undefined) {
        const record = await request("GET", `/orders/${encodeURIComponent(input.providerOrderId)}`);
        const providerStatus = asString(record.status) ?? "unknown";

        return {
          status:
            providerStatus === "paid"
              ? "captured"
              : providerStatus === "attempted"
                ? "pending"
                : "created",
          providerStatus,
          amountPaise: asNumber(record.amount) ?? 0,
          amountRefundedPaise: 0,
          currency: PAYMENT_CURRENCY,
          providerOrderId: asString(record.id) ?? input.providerOrderId,
        };
      }

      throw new PaymentProviderError(
        "invalid_request",
        "one of providerPaymentId, providerLinkId or providerOrderId is required",
      );
    },

    async refund(input: RefundInput): Promise<RefundResult> {
      assertAmount(input.amountPaise);

      const notes = sanitizeNotes({
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...input.notes,
      });
      const record = await request(
        "POST",
        `/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
        {
          headers: { "X-Refund-Idempotency": razorpayRefundKey(input.idempotencyKey) },
          body: {
            amount: input.amountPaise,
            speed: "normal",
            ...(notes === undefined ? {} : { notes }),
          },
        },
      );
      const status = asString(record.status);

      return {
        provider: "razorpay",
        providerRefundId: requireString(record, "id"),
        status: status === "processed" ? "processed" : status === "failed" ? "failed" : "pending",
        amountPaise: asNumber(record.amount) ?? input.amountPaise,
        currency: PAYMENT_CURRENCY,
      };
    },

    verifyWebhookSignature,
    verifyPaymentLinkCallback,

    async listPaymentsForDay(window: ProviderListWindow): Promise<ProviderPaymentRecord[]> {
      const items = await listAll("/payments", window);

      return items.map(mapListedPayment);
    },

    async listRefundsForDay(window: ProviderListWindow): Promise<ProviderRefundRecord[]> {
      const items = await listAll("/refunds", window);

      return items.map(mapListedRefund);
    },
  };
}
