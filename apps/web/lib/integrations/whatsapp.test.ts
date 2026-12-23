import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotificationRequest } from "./notifier";
import {
  MAX_WHATSAPP_TEXT_LENGTH,
  WHATSAPP_API_BASE_URL,
  WHATSAPP_API_VERSION,
  createWhatsAppNotifier,
  createWhatsAppTextReplier,
  normalizeWhatsAppRecipient,
  type WhatsAppNotifierConfig,
} from "./whatsapp";

const TOKEN = "EAAG-test-token-never-log";
const PHONE_NUMBER_ID = "102290129340398";

function request(overrides: Partial<NotificationRequest> = {}): NotificationRequest {
  return {
    channel: "whatsapp",
    recipient: "+91 98765 43210",
    templateCode: "a12_payment_receipt",
    providerTemplateName: "a12_payment_receipt",
    templateVariables: ["customer_name", "amount"],
    language: "en",
    body: "Hi Asha, your payment of ₹100 is received.",
    variables: { customer_name: "Asha", amount: "₹100" },
    idempotencyKey: "a12_payment_receipt:appointment-1:payment-1",
    ...overrides,
  };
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
): { calls: RecordedCall[]; fetchImpl: typeof fetch } {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return jsonResponse(body, status);
  });

  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function notifier(overrides: Partial<WhatsAppNotifierConfig> = {}) {
  return createWhatsAppNotifier({
    token: TOKEN,
    phoneNumberId: PHONE_NUMBER_ID,
    ...overrides,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("normalizeWhatsAppRecipient", () => {
  it("keeps digits only and rejects implausible numbers", () => {
    expect(normalizeWhatsAppRecipient("+91 98765 43210")).toBe("919876543210");
    expect(normalizeWhatsAppRecipient("12345")).toBeNull();
    expect(normalizeWhatsAppRecipient("owner@example.test")).toBeNull();
  });
});

describe("createWhatsAppNotifier", () => {
  it("requires a token and phone number id", () => {
    expect(() => createWhatsAppNotifier({ token: "", phoneNumberId: PHONE_NUMBER_ID })).toThrow();
    expect(() => createWhatsAppNotifier({ token: TOKEN, phoneNumberId: "" })).toThrow();
  });

  it("posts an approved template with ordered body parameters", async () => {
    const { calls, fetchImpl } = stubFetch({
      messaging_product: "whatsapp",
      messages: [{ id: "wamid.HBgM" }],
    });

    const result = await notifier({ fetchImpl }).send(request());

    expect(result).toEqual({ status: "sent", providerMessageId: "wamid.HBgM" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `${WHATSAPP_API_BASE_URL}/${WHATSAPP_API_VERSION}/${PHONE_NUMBER_ID}/messages`,
    );
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toEqual({
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
      accept: "application/json",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: {
        name: "a12_payment_receipt",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Asha" },
              { type: "text", text: "₹100" },
            ],
          },
        ],
      },
    });
  });

  it("omits components for a template without parameters and defaults the language", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });

    await notifier({ fetchImpl }).send(request({ templateVariables: [], language: undefined }));

    const body = JSON.parse(String(calls[0]?.init.body));
    expect(body.template).toEqual({ name: "a12_payment_receipt", language: { code: "en" } });
  });

  it("refuses to send without a provider template name", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });

    await expect(
      notifier({ fetchImpl }).send(request({ providerTemplateName: undefined })),
    ).resolves.toEqual(expect.objectContaining({ status: "failed", code: "template_incomplete" }));
    expect(calls).toHaveLength(0);
  });

  it("is all-or-nothing when a parameter is missing", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });

    const result = await notifier({ fetchImpl }).send(
      request({ variables: { customer_name: "Asha" } }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "template_incomplete",
      }),
    );
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid recipient before any request", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });

    const result = await notifier({ fetchImpl }).send(request({ recipient: "owner@example.test" }));

    expect(result).toEqual(
      expect.objectContaining({ status: "failed", retryable: false, code: "invalid_recipient" }),
    );
    expect(calls).toHaveLength(0);
  });

  it("maps 401 to a non-retryable auth failure without leaking the token", async () => {
    const { fetchImpl } = stubFetch(
      { error: { message: `Invalid token ${TOKEN}`, code: 190 } },
      401,
    );

    const result = await notifier({ fetchImpl }).send(request());

    expect(result).toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "provider_auth",
        providerCode: "190",
      }),
    );
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("maps 429 and 5xx to retryable failures", async () => {
    const rateLimited = await notifier({
      fetchImpl: stubFetch({ error: { message: "slow down" } }, 429).fetchImpl,
    }).send(request());
    const unavailable = await notifier({
      fetchImpl: stubFetch({ error: { message: "oops" } }, 503).fetchImpl,
    }).send(request());

    expect(rateLimited).toEqual(
      expect.objectContaining({ status: "failed", retryable: true, code: "rate_limited" }),
    );
    expect(unavailable).toEqual(
      expect.objectContaining({ status: "failed", retryable: true, code: "provider_unavailable" }),
    );
  });

  it("maps a 400 to a non-retryable rejection with the provider code", async () => {
    const { fetchImpl } = stubFetch(
      { error: { message: "Template does not exist", code: 132001 } },
      400,
    );

    await expect(notifier({ fetchImpl }).send(request())).resolves.toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "provider_rejected",
        providerCode: "132001",
      }),
    );
  });

  it("treats a network error or timeout as uncertain, never retryable", async () => {
    const network = await notifier({
      fetchImpl: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    }).send(request());

    expect(network).toEqual(expect.objectContaining({ status: "uncertain" }));

    vi.useFakeTimers();
    const hanging = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const pending = notifier({
      fetchImpl: hanging as unknown as typeof fetch,
      timeoutMs: 25,
    }).send(request());

    await vi.advanceTimersByTimeAsync(25);

    await expect(pending).resolves.toEqual(
      expect.objectContaining({ status: "uncertain", code: "network_error" }),
    );
  });

  it("is uncertain when the provider returns no message id", async () => {
    const { fetchImpl } = stubFetch({ messaging_product: "whatsapp", messages: [] });

    await expect(notifier({ fetchImpl }).send(request())).resolves.toEqual(
      expect.objectContaining({ status: "uncertain", code: "invalid_response" }),
    );
  });

  it("refuses a non-WhatsApp channel", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });

    await expect(notifier({ fetchImpl }).send(request({ channel: "email" }))).resolves.toEqual(
      expect.objectContaining({ status: "failed", code: "channel_not_configured" }),
    );
    expect(calls).toHaveLength(0);
  });
});

describe("createWhatsAppTextReplier", () => {
  function replier(overrides: Partial<WhatsAppNotifierConfig> = {}) {
    return createWhatsAppTextReplier({
      token: TOKEN,
      phoneNumberId: PHONE_NUMBER_ID,
      ...overrides,
    });
  }

  it("posts a free-form text message for the service window", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.TEXT" }] });

    const result = await replier({ fetchImpl }).sendText({
      recipient: "+91 98765 43210",
      body: "Reply 1 to book.",
      idempotencyKey: "wamid.IN:1",
    });

    expect(result).toEqual({ status: "sent", providerMessageId: "wamid.TEXT" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `${WHATSAPP_API_BASE_URL}/${WHATSAPP_API_VERSION}/${PHONE_NUMBER_ID}/messages`,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "text",
      text: { preview_url: false, body: "Reply 1 to book." },
    });
  });

  it("rejects an empty body, an oversized body and an invalid recipient before any request", async () => {
    const { calls, fetchImpl } = stubFetch({ messages: [{ id: "wamid.1" }] });
    const sender = replier({ fetchImpl });

    for (const request of [
      { recipient: "+919876543210", body: "   ", idempotencyKey: "k1" },
      {
        recipient: "+919876543210",
        body: "x".repeat(MAX_WHATSAPP_TEXT_LENGTH + 1),
        idempotencyKey: "k2",
      },
      { recipient: "owner@example.test", body: "Hello", idempotencyKey: "k3" },
    ]) {
      await expect(sender.sendText(request)).resolves.toEqual(
        expect.objectContaining({ status: "failed", retryable: false }),
      );
    }

    expect(calls).toHaveLength(0);
  });

  it("maps provider failures without leaking the token", async () => {
    const { fetchImpl } = stubFetch(
      { error: { message: `Invalid token ${TOKEN}`, code: 190 } },
      401,
    );

    const result = await replier({ fetchImpl }).sendText({
      recipient: "+919876543210",
      body: "Hello",
      idempotencyKey: "k1",
    });

    expect(result).toEqual(
      expect.objectContaining({ status: "failed", retryable: false, code: "provider_auth" }),
    );
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("treats a network error as uncertain", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(
      replier({ fetchImpl }).sendText({
        recipient: "+919876543210",
        body: "Hello",
        idempotencyKey: "k1",
      }),
    ).resolves.toEqual(expect.objectContaining({ status: "uncertain" }));
  });
});
