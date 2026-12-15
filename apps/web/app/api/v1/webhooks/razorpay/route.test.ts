import { beforeEach, describe, expect, it, vi } from "vitest";

const webhookService = vi.hoisted(() => ({ handleRazorpayWebhook: vi.fn() }));

vi.mock("@/lib/server/payments-webhook", () => webhookService);

import { POST } from "./route";

function post(
  body: string,
  headers: Record<string, string> = {
    "x-razorpay-signature": "signature",
    "x-razorpay-event-id": "evt_1",
  },
): Request {
  return new Request("http://localhost/api/v1/webhooks/razorpay", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  webhookService.handleRazorpayWebhook.mockResolvedValue({
    status: 200,
    body: { data: { status: "processed" } },
  });
});

describe("POST /api/v1/webhooks/razorpay", () => {
  it("passes the raw body and the signature headers through unchanged", async () => {
    // Odd spacing: the route must not re-serialise before verification.
    const rawBody =
      '{"event":"payment.captured",   "payload":{"payment":{"entity":{"id":"pay_1"}}}}';

    const response = await POST(post(rawBody));

    expect(response.status).toBe(200);
    expect(webhookService.handleRazorpayWebhook).toHaveBeenCalledTimes(1);
    expect(webhookService.handleRazorpayWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody,
        signature: "signature",
        eventId: "evt_1",
        now: expect.any(Date),
      }),
    );
    await expect(response.json()).resolves.toEqual({ data: { status: "processed" } });
  });

  it("passes missing headers as null", async () => {
    await POST(post("{}", {}));

    expect(webhookService.handleRazorpayWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ signature: null, eventId: null }),
    );
  });

  it("keeps the service's rejection status and error body", async () => {
    webhookService.handleRazorpayWebhook.mockResolvedValue({
      status: 401,
      body: { error: { code: "INVALID_SIGNATURE", message: "The webhook signature is invalid." } },
    });

    const response = await POST(post("{}", {}));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: { code: "INVALID_SIGNATURE", message: "The webhook signature is invalid." },
    });
  });

  it("maps a retryable failure to 503", async () => {
    webhookService.handleRazorpayWebhook.mockResolvedValue({
      status: 503,
      body: { error: { code: "PAYMENT_UNAVAILABLE", message: "Retry." } },
    });

    expect((await POST(post("{}"))).status).toBe(503);
  });
});
