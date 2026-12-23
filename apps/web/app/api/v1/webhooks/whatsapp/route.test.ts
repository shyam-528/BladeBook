import { beforeEach, describe, expect, it, vi } from "vitest";

const webhookService = vi.hoisted(() => ({
  handleWhatsAppWebhook: vi.fn(),
  verifyWebhookChallenge: vi.fn(),
}));

vi.mock("@/lib/server/whatsapp-webhook", () => webhookService);

import { GET, POST } from "./route";

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/webhooks/whatsapp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

function get(query: string): Request {
  return new Request(`http://localhost/api/v1/webhooks/whatsapp?${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  webhookService.verifyWebhookChallenge.mockReturnValue({ status: 200, challenge: "1158201444" });
  webhookService.handleWhatsAppWebhook.mockResolvedValue({
    status: 200,
    body: { data: { status: "processed" } },
  });
});

describe("GET /api/v1/webhooks/whatsapp", () => {
  it("passes the hub parameters and the configured token to the verifier", async () => {
    vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "verify-token");

    const response = await GET(
      get("hub.mode=subscribe&hub.verify_token=verify-token&hub.challenge=1158201444"),
    );

    expect(webhookService.verifyWebhookChallenge).toHaveBeenCalledWith({
      mode: "subscribe",
      token: "verify-token",
      challenge: "1158201444",
      expectedToken: "verify-token",
    });
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("1158201444");
    vi.unstubAllEnvs();
  });

  it("turns a rejected verification into 403", async () => {
    webhookService.verifyWebhookChallenge.mockReturnValue({ status: 403 });

    const response = await GET(get("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"));

    expect(response.status).toBe(403);
    await expect(response.text()).resolves.toBe("Webhook verification failed.");
  });

  it("turns an unconfigured verification into 503", async () => {
    webhookService.verifyWebhookChallenge.mockReturnValue({ status: 503 });

    expect((await GET(get("hub.mode=subscribe&hub.challenge=1"))).status).toBe(503);
  });
});

describe("POST /api/v1/webhooks/whatsapp", () => {
  it("passes the raw body and signature through unchanged", async () => {
    // Odd spacing: the route must not re-serialise before verification.
    const rawBody = '{"object":"whatsapp_business_account",   "entry":[]}';

    const response = await POST(post(rawBody, { "x-hub-signature-256": "sha256=abc" }));

    expect(response.status).toBe(200);
    expect(webhookService.handleWhatsAppWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody,
        signature: "sha256=abc",
        now: expect.any(Date),
      }),
    );
    await expect(response.json()).resolves.toEqual({ data: { status: "processed" } });
  });

  it("passes a missing signature as null", async () => {
    await POST(post("{}"));

    expect(webhookService.handleWhatsAppWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ signature: null }),
    );
  });

  it("keeps the service's rejection status and error body", async () => {
    webhookService.handleWhatsAppWebhook.mockResolvedValue({
      status: 401,
      body: { error: { code: "INVALID_SIGNATURE", message: "The webhook signature is invalid." } },
    });

    const response = await POST(post("{}", { "x-hub-signature-256": "sha256=bad" }));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: { code: "INVALID_SIGNATURE", message: "The webhook signature is invalid." },
    });
  });
});
