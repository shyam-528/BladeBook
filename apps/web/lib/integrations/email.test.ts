import { describe, expect, it, vi } from "vitest";
import {
  RESEND_API_BASE_URL,
  createEmailNotifier,
  normalizeEmailRecipient,
  resendIdempotencyKey,
  type EmailNotifierConfig,
} from "./email";
import type { NotificationRequest } from "./notifier";

const API_KEY = "re_test_key_never_log";
const FROM = "BladeBook <bookings@example.test>";

function request(overrides: Partial<NotificationRequest> = {}): NotificationRequest {
  return {
    channel: "email",
    recipient: "owner@example.test",
    templateCode: "a25_weekly_report",
    subject: "Weekly report",
    body: "Revenue: ₹1,000",
    variables: {},
    idempotencyKey: "a25_weekly_report:none:2026-12-14",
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

function stubFetch(body: unknown, status = 200): { calls: RecordedCall[]; fetchImpl: typeof fetch } {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return jsonResponse(body, status);
  });

  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function notifier(overrides: Partial<EmailNotifierConfig> = {}) {
  return createEmailNotifier({ apiKey: API_KEY, from: FROM, ...overrides });
}

describe("normalizeEmailRecipient", () => {
  it("accepts only an email address", () => {
    expect(normalizeEmailRecipient(" owner@example.test ")).toBe("owner@example.test");
    expect(normalizeEmailRecipient("+919876543210")).toBeNull();
    expect(normalizeEmailRecipient("not-an-address")).toBeNull();
  });
});

describe("resendIdempotencyKey", () => {
  it("passes short keys through and hashes long ones stably", () => {
    expect(resendIdempotencyKey("short-key")).toBe("short-key");

    const long = "x".repeat(300);
    const hashed = resendIdempotencyKey(long);

    expect(hashed).toHaveLength(64);
    expect(resendIdempotencyKey(long)).toBe(hashed);
  });
});

describe("createEmailNotifier", () => {
  it("requires an API key and a sender", () => {
    expect(() => createEmailNotifier({ apiKey: "", from: FROM })).toThrow();
    expect(() => createEmailNotifier({ apiKey: API_KEY, from: "" })).toThrow();
    expect(() => createEmailNotifier({ apiKey: API_KEY, from: "not-an-address" })).toThrow();
  });

  it("posts the email with the dedupe key as Idempotency-Key", async () => {
    const { calls, fetchImpl } = stubFetch({ id: "email-1" });

    const result = await notifier({ fetchImpl }).send(request());

    expect(result).toEqual({ status: "sent", providerMessageId: "email-1" });
    expect(calls[0]?.url).toBe(`${RESEND_API_BASE_URL}/emails`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toEqual({
      authorization: `Bearer ${API_KEY}`,
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": "a25_weekly_report:none:2026-12-14",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      from: FROM,
      to: ["owner@example.test"],
      subject: "Weekly report",
      text: "Revenue: ₹1,000",
    });
  });

  it("never invents a recipient: a phone number is rejected before any request", async () => {
    const { calls, fetchImpl } = stubFetch({ id: "email-1" });

    const result = await notifier({ fetchImpl }).send(request({ recipient: "+919876543210" }));

    expect(result).toEqual(
      expect.objectContaining({ status: "failed", retryable: false, code: "invalid_recipient" }),
    );
    expect(calls).toHaveLength(0);
  });

  it("refuses an empty subject or body", async () => {
    const { calls, fetchImpl } = stubFetch({ id: "email-1" });

    await expect(notifier({ fetchImpl }).send(request({ subject: "" }))).resolves.toEqual(
      expect.objectContaining({ status: "failed", code: "template_incomplete" }),
    );
    await expect(notifier({ fetchImpl }).send(request({ body: "  " }))).resolves.toEqual(
      expect.objectContaining({ status: "failed", code: "template_incomplete" }),
    );
    expect(calls).toHaveLength(0);
  });

  it("maps 401/422 to non-retryable and 429/5xx to retryable failures", async () => {
    const auth = await notifier({
      fetchImpl: stubFetch({ message: "Invalid API key", name: "validation_error" }, 401).fetchImpl,
    }).send(request());
    const rejected = await notifier({
      fetchImpl: stubFetch({ message: "Invalid from", name: "validation_error" }, 422).fetchImpl,
    }).send(request());
    const limited = await notifier({
      fetchImpl: stubFetch({ message: "Too many", name: "rate_limit_exceeded" }, 429).fetchImpl,
    }).send(request());
    const down = await notifier({
      fetchImpl: stubFetch({ message: "Unavailable", name: "internal_server_error" }, 503).fetchImpl,
    }).send(request());

    expect(auth).toEqual(
      expect.objectContaining({ status: "failed", retryable: false, code: "provider_auth" }),
    );
    expect(rejected).toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "provider_rejected",
        providerCode: "validation_error",
      }),
    );
    expect(limited).toEqual(
      expect.objectContaining({ status: "failed", retryable: true, code: "rate_limited" }),
    );
    expect(down).toEqual(
      expect.objectContaining({ status: "failed", retryable: true, code: "provider_unavailable" }),
    );
  });

  it("treats a network error as uncertain", async () => {
    const result = await notifier({
      fetchImpl: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    }).send(request());

    expect(result).toEqual(expect.objectContaining({ status: "uncertain", code: "network_error" }));
  });

  it("is uncertain when the provider returns no id", async () => {
    const { fetchImpl } = stubFetch({});

    await expect(notifier({ fetchImpl }).send(request())).resolves.toEqual(
      expect.objectContaining({ status: "uncertain", code: "invalid_response" }),
    );
  });

  it("refuses a non-email channel", async () => {
    const { calls, fetchImpl } = stubFetch({ id: "email-1" });

    await expect(notifier({ fetchImpl }).send(request({ channel: "whatsapp" }))).resolves.toEqual(
      expect.objectContaining({ status: "failed", code: "channel_not_configured" }),
    );
    expect(calls).toHaveLength(0);
  });
});
