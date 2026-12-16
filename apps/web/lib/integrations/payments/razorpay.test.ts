import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  RAZORPAY_API_BASE_URL,
  createRazorpayProvider,
  razorpayReference,
  razorpayRefundKey,
  type RazorpayProviderConfig,
} from "./razorpay";
import { PaymentProviderError } from "./types";

const KEY_ID = "rzp_test_key_id";
const KEY_SECRET = "rzp_test_key_secret";
const WEBHOOK_SECRET = "rzp_test_webhook_secret";

function hmac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function stubFetch(
  body: unknown,
  status = 200,
): {
  calls: RecordedCall[];
  fetchImpl: typeof fetch;
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return jsonResponse(body, status);
  });

  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function provider(overrides: Partial<RazorpayProviderConfig> = {}) {
  return createRazorpayProvider({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    webhookSecret: WEBHOOK_SECRET,
    ...overrides,
  });
}

function headersOf(call: RecordedCall): Record<string, string> {
  return (call.init.headers ?? {}) as Record<string, string>;
}

describe("Razorpay webhook signature", () => {
  const rawBody = JSON.stringify({
    entity: "event",
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_1", amount: 10000 } } },
  });

  it("accepts the HMAC of the raw body with the webhook secret", () => {
    expect(
      provider().verifyWebhookSignature({ rawBody, signature: hmac(rawBody, WEBHOOK_SECRET) }),
    ).toBe(true);
  });

  it("rejects an invalid or missing signature", () => {
    expect(provider().verifyWebhookSignature({ rawBody, signature: "0".repeat(64) })).toBe(false);
    expect(provider().verifyWebhookSignature({ rawBody, signature: null })).toBe(false);
    expect(provider().verifyWebhookSignature({ rawBody, signature: "" })).toBe(false);
    expect(provider().verifyWebhookSignature({ rawBody, signature: "zzzz" })).toBe(false);
  });

  it("rejects a signature made with another secret", () => {
    expect(
      provider().verifyWebhookSignature({ rawBody, signature: hmac(rawBody, "some-other-secret") }),
    ).toBe(false);
  });

  it("rejects a tampered body even with the original signature", () => {
    const signature = hmac(rawBody, WEBHOOK_SECRET);
    const tampered = rawBody.replace("10000", "1");

    expect(tampered).not.toBe(rawBody);
    expect(provider().verifyWebhookSignature({ rawBody: tampered, signature })).toBe(false);
  });

  it("rejects a re-serialised body: the signature covers the exact bytes", () => {
    const signature = hmac(rawBody, WEBHOOK_SECRET);
    const pretty = JSON.stringify(JSON.parse(rawBody), null, 2);

    expect(provider().verifyWebhookSignature({ rawBody: pretty, signature })).toBe(false);
  });

  it("fails closed when no webhook secret is configured", () => {
    const signature = hmac(rawBody, WEBHOOK_SECRET);

    expect(
      createRazorpayProvider({ keyId: KEY_ID, keySecret: KEY_SECRET }).verifyWebhookSignature({
        rawBody,
        signature,
      }),
    ).toBe(false);
  });
});

describe("Razorpay payment-link callback signature", () => {
  const params = {
    paymentLinkId: "plink_1",
    paymentLinkReferenceId: "booking-1-deposit",
    paymentLinkStatus: "paid",
    paymentId: "pay_1",
  };

  function sign(values: typeof params, secret = KEY_SECRET): string {
    return hmac(
      [
        values.paymentLinkId,
        values.paymentLinkReferenceId,
        values.paymentLinkStatus,
        values.paymentId,
      ].join("|"),
      secret,
    );
  }

  it("accepts a correctly signed callback", () => {
    expect(provider().verifyPaymentLinkCallback({ ...params, signature: sign(params) })).toBe(true);
  });

  it("rejects changed parameters, another secret and a missing signature", () => {
    const signature = sign(params);

    expect(
      provider().verifyPaymentLinkCallback({
        ...params,
        paymentLinkStatus: "cancelled",
        signature,
      }),
    ).toBe(false);
    expect(provider().verifyPaymentLinkCallback({ ...params, paymentId: "pay_2", signature })).toBe(
      false,
    );
    expect(
      provider().verifyPaymentLinkCallback({ ...params, signature: sign(params, "wrong-secret") }),
    ).toBe(false);
    expect(provider().verifyPaymentLinkCallback({ ...params, signature: null })).toBe(false);
  });
});

describe("Razorpay idempotency references", () => {
  it("passes a valid reference through unchanged", () => {
    expect(razorpayReference("booking-1-deposit")).toBe("booking-1-deposit");
    expect(razorpayReference("  booking_2  ")).toBe("booking_2");
  });

  it("hashes a long or unsafe reference deterministically", () => {
    const long = "x".repeat(80);
    const hashed = razorpayReference(long);

    expect(hashed).toMatch(/^[0-9a-f]{40}$/);
    expect(razorpayReference(long)).toBe(hashed);
    expect(razorpayReference("key with spaces")).toMatch(/^[0-9a-f]{40}$/);
    expect(razorpayReference("key with spaces")).toBe(razorpayReference("key with spaces"));
  });

  it("rejects an empty reference", () => {
    expect(() => razorpayReference("   ")).toThrow(PaymentProviderError);
  });

  it("keeps a valid refund key and hashes a malformed one", () => {
    expect(razorpayRefundKey("refund_1234567890")).toBe("refund_1234567890");
    expect(razorpayRefundKey("short")).toMatch(/^[0-9a-f]{64}$/);
    expect(razorpayRefundKey("has spaces in it")).toMatch(/^[0-9a-f]{64}$/);
    expect(razorpayRefundKey("has spaces in it")).toBe(razorpayRefundKey("has spaces in it"));
  });
});

describe("createRazorpayProvider configuration", () => {
  it("refuses to build without keys", () => {
    expect(() => createRazorpayProvider({ keyId: "", keySecret: KEY_SECRET })).toThrow(
      PaymentProviderError,
    );
    expect(() => createRazorpayProvider({ keyId: KEY_ID, keySecret: "  " })).toThrow(
      PaymentProviderError,
    );
  });
});

describe("Razorpay payment link", () => {
  it("posts integer paise to the payment links endpoint", async () => {
    const { calls, fetchImpl } = stubFetch({
      id: "plink_1",
      entity: "payment_link",
      amount: 10000,
      currency: "INR",
      status: "created",
      short_url: "https://rzp.io/i/abc123",
      reference_id: "booking-1-deposit",
    });

    const result = await provider({ fetchImpl }).createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: "booking-1-deposit",
      description: "Deposit for your appointment",
      customer: { name: "Asha", mobile: "+919876543210" },
      expireBy: new Date("2026-12-16T10:00:00.000Z"),
      callbackUrl: "https://honeyglow.example/pay/callback",
      notes: { appointment_id: "a1" },
    });

    expect(result).toEqual({
      provider: "razorpay",
      providerLinkId: "plink_1",
      shortUrl: "https://rzp.io/i/abc123",
      status: "created",
      amountPaise: 10000,
      currency: "INR",
    });

    const call = calls[0];

    expect(calls).toHaveLength(1);
    expect(call?.url).toBe(`${RAZORPAY_API_BASE_URL}/payment_links`);
    expect(call?.init.method).toBe("POST");

    const headers = headersOf(call as RecordedCall);

    expect(headers.authorization).toBe(
      `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64")}`,
    );
    expect(headers["content-type"]).toBe("application/json");

    const body = JSON.parse(String(call?.init.body)) as Record<string, unknown>;

    expect(body).toMatchObject({
      amount: 10000,
      currency: "INR",
      reference_id: "booking-1-deposit",
      notify: { sms: false, email: false },
      reminder_enable: false,
      callback_method: "get",
      callback_url: "https://honeyglow.example/pay/callback",
      customer: { name: "Asha", contact: "+919876543210" },
      notes: { appointment_id: "a1" },
    });
    expect(body.expire_by).toBe(Math.floor(Date.parse("2026-12-16T10:00:00.000Z") / 1000));
  });

  it("rejects a bad amount before any network call", async () => {
    const fetchImpl = vi.fn();

    await expect(
      provider({ fetchImpl: fetchImpl as unknown as typeof fetch }).createPaymentLink({
        amountPaise: 10.5,
        purpose: "full",
        idempotencyKey: "key-1",
        description: "Bad",
      }),
    ).rejects.toMatchObject({ code: "invalid_amount" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps an unknown link status to unknown instead of guessing", async () => {
    const { fetchImpl } = stubFetch({
      id: "plink_9",
      amount: 500,
      status: "something_new",
      short_url: "https://rzp.io/i/new",
    });

    const result = await provider({ fetchImpl }).createPaymentLink({
      amountPaise: 500,
      purpose: "full",
      idempotencyKey: "key-9",
      description: "New status",
    });

    expect(result.status).toBe("unknown");
  });
});

describe("Razorpay payment status", () => {
  it("maps a partially refunded captured payment", async () => {
    const { calls, fetchImpl } = stubFetch({
      id: "pay_1",
      entity: "payment",
      amount: 10000,
      amount_refunded: 4000,
      currency: "INR",
      status: "captured",
      method: "upi",
      order_id: "order_1",
      captured: true,
    });

    const result = await provider({ fetchImpl }).getPaymentStatus({ providerPaymentId: "pay_1" });

    expect(calls[0]?.url).toBe(`${RAZORPAY_API_BASE_URL}/payments/pay_1`);
    expect(result).toMatchObject({
      status: "partially_refunded",
      providerStatus: "captured",
      amountPaise: 10000,
      amountRefundedPaise: 4000,
      currency: "INR",
      providerPaymentId: "pay_1",
      providerOrderId: "order_1",
      method: "upi",
    });
  });

  it("maps a fully refunded payment", async () => {
    const { fetchImpl } = stubFetch({
      id: "pay_2",
      amount: 10000,
      amount_refunded: 10000,
      status: "refunded",
      method: "card",
    });

    const result = await provider({ fetchImpl }).getPaymentStatus({ providerPaymentId: "pay_2" });

    expect(result.status).toBe("refunded");
  });

  it("maps a paid payment link and its last payment id", async () => {
    const { fetchImpl } = stubFetch({
      id: "plink_1",
      amount: 10000,
      status: "paid",
      payments: [{ payment_id: "pay_1", status: "captured" }],
    });

    const result = await provider({ fetchImpl }).getPaymentStatus({ providerLinkId: "plink_1" });

    expect(result).toMatchObject({
      status: "captured",
      providerStatus: "paid",
      amountPaise: 10000,
      providerLinkId: "plink_1",
      providerPaymentId: "pay_1",
    });
  });

  it("requires at least one provider id", async () => {
    await expect(provider().getPaymentStatus({})).rejects.toMatchObject({
      code: "invalid_request",
    });
  });
});

describe("Razorpay refund", () => {
  it("sends an idempotency header and maps the refund", async () => {
    const { calls, fetchImpl } = stubFetch({
      id: "rfnd_1",
      entity: "refund",
      amount: 4000,
      currency: "INR",
      payment_id: "pay_1",
      status: "processed",
    });

    const result = await provider({ fetchImpl }).refund({
      providerPaymentId: "pay_1",
      amountPaise: 4000,
      idempotencyKey: "refund:booking 1",
      reason: "Cancelled 2 hours before",
    });

    expect(result).toEqual({
      provider: "razorpay",
      providerRefundId: "rfnd_1",
      status: "processed",
      amountPaise: 4000,
      currency: "INR",
    });

    const call = calls[0] as RecordedCall;

    expect(call.url).toBe(`${RAZORPAY_API_BASE_URL}/payments/pay_1/refund`);
    expect(headersOf(call)["X-Refund-Idempotency"]).toMatch(/^[0-9a-f]{64}$/);

    const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;

    expect(body).toMatchObject({
      amount: 4000,
      speed: "normal",
      notes: { reason: "Cancelled 2 hours before" },
    });
  });
});

describe("Razorpay errors", () => {
  it("turns a provider error body into a typed error without credentials", async () => {
    const { fetchImpl } = stubFetch(
      { error: { code: "BAD_REQUEST_ERROR", description: "The amount must be at least INR 1.00" } },
      400,
    );

    const error = await provider({ fetchImpl })
      .createOrder({ amountPaise: 50, purpose: "full", idempotencyKey: "order-1" })
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(PaymentProviderError);
    expect(error).toMatchObject({
      code: "http_error",
      providerCode: "BAD_REQUEST_ERROR",
      httpStatus: 400,
      retryable: false,
      message: "The amount must be at least INR 1.00",
    });
    expect(String((error as Error).message)).not.toContain(KEY_SECRET);
  });

  it("marks 5xx and 429 as retryable", async () => {
    for (const status of [500, 429]) {
      const { fetchImpl } = stubFetch({ error: { description: "Try later" } }, status);

      await expect(
        provider({ fetchImpl }).createOrder({
          amountPaise: 10000,
          purpose: "full",
          idempotencyKey: `order-${status}`,
        }),
      ).rejects.toMatchObject({ code: "http_error", httpStatus: status, retryable: true });
    }
  });

  it("reports a network failure as retryable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    await expect(
      provider({ fetchImpl: fetchImpl as unknown as typeof fetch }).createOrder({
        amountPaise: 10000,
        purpose: "full",
        idempotencyKey: "order-network",
      }),
    ).rejects.toMatchObject({ code: "network_error", retryable: true });
  });

  it("rejects an unreadable success response", async () => {
    const fetchImpl = vi.fn(async () => new Response("not json", { status: 200 }));

    await expect(
      provider({ fetchImpl: fetchImpl as unknown as typeof fetch }).createOrder({
        amountPaise: 10000,
        purpose: "full",
        idempotencyKey: "order-garbage",
      }),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("Razorpay reconciliation lists", () => {
  const window = {
    from: new Date("2026-12-15T00:00:00.000Z"),
    to: new Date("2026-12-16T00:00:00.000Z"),
  };
  const fromSeconds = Math.floor(window.from.getTime() / 1000);
  // `to` is exclusive in our window; the provider filter is inclusive.
  const toSeconds = Math.ceil(window.to.getTime() / 1000) - 1;

  function sequenceFetch(bodies: unknown[]): {
    calls: RecordedCall[];
    fetchImpl: typeof fetch;
  } {
    const calls: RecordedCall[] = [];
    let index = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      const body = bodies[Math.min(index, bodies.length - 1)];
      index += 1;

      return jsonResponse(body);
    });

    return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
  }

  function paymentItem(id: string, overrides: Record<string, unknown> = {}) {
    return {
      id,
      entity: "payment",
      amount: 10000,
      amount_refunded: 0,
      currency: "INR",
      status: "captured",
      created_at: 1_765_774_800,
      order_id: null,
      ...overrides,
    };
  }

  function refundItem(id: string, overrides: Record<string, unknown> = {}) {
    return {
      id,
      entity: "refund",
      amount: 4000,
      currency: "INR",
      payment_id: "pay_parent",
      status: "processed",
      created_at: 1_765_774_900,
      ...overrides,
    };
  }

  it("pages payments with count and skip until a short page", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => paymentItem(`pay_${index}`));
    const secondPage = [paymentItem("pay_100", { amount: 5000, status: "failed" })];
    const { calls, fetchImpl } = sequenceFetch([
      { entity: "collection", count: 100, items: firstPage },
      { entity: "collection", count: 1, items: secondPage },
    ]);

    const records = await provider({ fetchImpl }).listPaymentsForDay(window);

    expect(records).toHaveLength(101);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe(
      `${RAZORPAY_API_BASE_URL}/payments?from=${fromSeconds}&to=${toSeconds}&count=100&skip=0`,
    );
    expect(calls[1]?.url).toBe(
      `${RAZORPAY_API_BASE_URL}/payments?from=${fromSeconds}&to=${toSeconds}&count=100&skip=100`,
    );
    expect(headersOf(calls[0] as RecordedCall).authorization).toMatch(/^Basic /);
    expect(records[0]).toEqual({
      providerPaymentId: "pay_0",
      amountPaise: 10000,
      amountRefundedPaise: 0,
      status: "captured",
      providerStatus: "captured",
      createdAt: new Date(1_765_774_800 * 1000).toISOString(),
      currency: "INR",
    });
    expect(records[100]).toMatchObject({ providerPaymentId: "pay_100", status: "failed" });
  });

  it("pages refunds and keeps the parent payment id", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => refundItem(`rfnd_${index}`));
    const secondPage = [refundItem("rfnd_100", { status: "pending" })];
    const { calls, fetchImpl } = sequenceFetch([
      { entity: "collection", count: 100, items: firstPage },
      { entity: "collection", count: 1, items: secondPage },
    ]);

    const records = await provider({ fetchImpl }).listRefundsForDay(window);

    expect(records).toHaveLength(101);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe(
      `${RAZORPAY_API_BASE_URL}/refunds?from=${fromSeconds}&to=${toSeconds}&count=100&skip=0`,
    );
    expect(records[0]).toEqual({
      providerRefundId: "rfnd_0",
      providerPaymentId: "pay_parent",
      amountPaise: 4000,
      status: "processed",
      providerStatus: "processed",
      createdAt: new Date(1_765_774_900 * 1000).toISOString(),
      currency: "INR",
    });
    expect(records[100]?.status).toBe("pending");
  });

  it("stops after one call when the first page is short", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      { entity: "collection", count: 1, items: [paymentItem("pay_only")] },
    ]);

    await provider({ fetchImpl }).listPaymentsForDay(window);

    expect(calls).toHaveLength(1);
  });

  it("rejects an invalid window before any network call", async () => {
    const fetchImpl = vi.fn();

    await expect(
      provider({ fetchImpl: fetchImpl as unknown as typeof fetch }).listPaymentsForDay({
        from: window.to,
        to: window.from,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a listed payment without an amount or creation time", async () => {
    const { fetchImpl } = sequenceFetch([
      { entity: "collection", count: 1, items: [{ id: "pay_broken", status: "captured" }] },
    ]);

    await expect(provider({ fetchImpl }).listPaymentsForDay(window)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
