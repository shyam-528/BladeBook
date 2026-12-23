import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TextReplier } from "@/lib/integrations/notifier";

const webhookData = vi.hoisted(() => ({
  insertWebhookEvent: vi.fn(),
  updateWebhookEventStatus: vi.fn(),
}));

vi.mock("@/lib/data/webhooks", () => webhookData);

const deliveryData = vi.hoisted(() => ({ recordProviderStatus: vi.fn() }));

vi.mock("@/lib/data/delivery", () => deliveryData);

const optOut = vi.hoisted(() => ({ revokeMarketingConsent: vi.fn() }));

vi.mock("@/lib/server/marketing-opt-out", () => optOut);

const bot = vi.hoisted(() => ({ handleInboundWhatsAppText: vi.fn() }));

vi.mock("@/lib/server/whatsapp-bot", () => bot);

import {
  handleWhatsAppWebhook,
  verifyWhatsAppSignature,
  verifyWebhookChallenge,
} from "./whatsapp-webhook";

const SECRET = "meta-app-secret-for-tests";
const WAMID = "wamid.INBOUND1";
const NOW = new Date("2026-12-23T10:00:00.000Z");
const RECENT_TIMESTAMP = String(Math.floor(NOW.getTime() / 1000) - 60);

function signature(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

function messageBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              contacts: [{ profile: { name: "Asha" }, wa_id: "919876543210" }],
              messages: [
                {
                  from: "919876543210",
                  id: WAMID,
                  timestamp: RECENT_TIMESTAMP,
                  type: "text",
                  text: { body: "MENU" },
                  ...overrides,
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function statusBody(status = "delivered"): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              statuses: [
                {
                  id: "wamid.OUTBOUND1",
                  status,
                  timestamp: "1766484100",
                  recipient_id: "919876543210",
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function preferenceBody(value: string): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              user_preferences: [
                {
                  wa_id: "919876543210",
                  category: "marketing_messages",
                  value,
                  timestamp: 1766484200,
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function textReplier(): TextReplier & { sendText: ReturnType<typeof vi.fn> } {
  return {
    channels: ["whatsapp"],
    sendText: vi.fn(async () => ({ status: "sent" as const, providerMessageId: "wamid.OUT" })),
  };
}

function storedEvent(status = "received") {
  return {
    id: "event-1",
    provider: "whatsapp",
    eventId: WAMID,
    eventType: "message.text",
    payload: {},
    signatureVerified: true,
    status,
    processedAt: null,
    error: null,
    receivedAt: "2026-12-23T10:00:00.000Z",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WHATSAPP_APP_SECRET", SECRET);
  webhookData.insertWebhookEvent.mockResolvedValue({
    status: "ok",
    data: { inserted: true, event: storedEvent() },
  });
  webhookData.updateWebhookEventStatus.mockResolvedValue({ status: "ok", data: true });
  deliveryData.recordProviderStatus.mockResolvedValue({ status: "ok", data: "recorded" });
  optOut.revokeMarketingConsent.mockResolvedValue({
    status: "revoked",
    customerId: "c0000000-0000-4000-8000-000000000001",
  });
  bot.handleInboundWhatsAppText.mockResolvedValue({ status: "replied" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyWhatsAppSignature", () => {
  const body = '{"object":"whatsapp_business_account"}';

  it("accepts the HMAC of the raw body", () => {
    expect(
      verifyWhatsAppSignature({ rawBody: body, signature: signature(body), appSecret: SECRET }),
    ).toBe(true);
  });

  it("rejects a forged signature, a tampered body and a missing header", () => {
    expect(
      verifyWhatsAppSignature({
        rawBody: body,
        signature: signature(body, "another-secret"),
        appSecret: SECRET,
      }),
    ).toBe(false);

    expect(
      verifyWhatsAppSignature({
        rawBody: `${body} `,
        signature: signature(body),
        appSecret: SECRET,
      }),
    ).toBe(false);

    expect(verifyWhatsAppSignature({ rawBody: body, signature: null, appSecret: SECRET })).toBe(
      false,
    );
    expect(
      verifyWhatsAppSignature({ rawBody: body, signature: "sha256=short", appSecret: SECRET }),
    ).toBe(false);
  });

  it("fails closed without an app secret", () => {
    expect(
      verifyWhatsAppSignature({ rawBody: body, signature: signature(body), appSecret: "" }),
    ).toBe(false);
  });
});

describe("verifyWebhookChallenge", () => {
  it("echoes the challenge only for the configured token", () => {
    expect(
      verifyWebhookChallenge({
        mode: "subscribe",
        token: "verify-token",
        challenge: "1158201444",
        expectedToken: "verify-token",
      }),
    ).toEqual({ status: 200, challenge: "1158201444" });
  });

  it("rejects a wrong token, a wrong mode or a missing challenge", () => {
    for (const input of [
      { mode: "subscribe", token: "wrong", challenge: "1" },
      { mode: "unsubscribe", token: "verify-token", challenge: "1" },
      { mode: "subscribe", token: "verify-token", challenge: null },
      { mode: "subscribe", token: null, challenge: "1" },
    ]) {
      expect(verifyWebhookChallenge({ ...input, expectedToken: "verify-token" })).toEqual({
        status: 403,
      });
    }
  });

  it("is unavailable when no verify token is configured", () => {
    expect(
      verifyWebhookChallenge({
        mode: "subscribe",
        token: "anything",
        challenge: "1",
        expectedToken: "",
      }),
    ).toEqual({ status: 503 });
  });
});

describe("handleWhatsAppWebhook", () => {
  it("rejects a forged signature without any write or bot call", async () => {
    const rawBody = messageBody();

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody, "forged"),
      now: new Date(),
    });

    expect(result.status).toBe(401);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
    expect(bot.handleInboundWhatsAppText).not.toHaveBeenCalled();
  });

  it("rejects a missing signature", async () => {
    const result = await handleWhatsAppWebhook({
      rawBody: messageBody(),
      signature: null,
      now: new Date(),
    });

    expect(result.status).toBe(401);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("fails closed when the app secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    const rawBody = messageBody();

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
    });

    expect(result.status).toBe(503);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("rejects signed but invalid JSON", async () => {
    const rawBody = "{not json";

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
    });

    expect(result.status).toBe(400);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("records one inbound message, runs the bot and sends through the replier", async () => {
    const replier = textReplier();
    const now = new Date("2026-12-23T10:00:00.000Z");

    const result = await handleWhatsAppWebhook({
      rawBody: messageBody(),
      signature: signature(messageBody()),
      now,
      deps: { textReplier: replier },
    });

    expect(result.status).toBe(200);
    expect(webhookData.insertWebhookEvent).toHaveBeenCalledWith({
      provider: "whatsapp",
      eventId: WAMID,
      eventType: "message.text",
      payload: expect.objectContaining({
        messageId: WAMID,
        type: "text",
        hasText: true,
      }),
      signatureVerified: true,
    });
    expect(bot.handleInboundWhatsAppText).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: "919876543210",
        messageId: WAMID,
        text: "MENU",
        canReply: true,
      }),
      expect.any(Function),
    );

    // The reply function sends text to the sender with a stable key.
    const [, reply] = bot.handleInboundWhatsAppText.mock.calls[0] as [
      unknown,
      (text: string) => Promise<unknown>,
    ];

    await reply("Menu text");

    expect(replier.sendText).toHaveBeenCalledWith({
      recipient: "+919876543210",
      body: "Menu text",
      idempotencyKey: `${WAMID}:1`,
    });
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ status: "processed" }),
    );
  });

  it("closes the reply window for an old message", async () => {
    const rawBody = messageBody({
      timestamp: String(Math.floor(NOW.getTime() / 1000) - 25 * 3600),
    });

    await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: NOW,
      deps: { textReplier: textReplier() },
    });

    expect(bot.handleInboundWhatsAppText).toHaveBeenCalledWith(
      expect.objectContaining({ canReply: false }),
      expect.any(Function),
    );
  });

  it("processes a duplicate message id once", async () => {
    webhookData.insertWebhookEvent.mockResolvedValue({
      status: "ok",
      data: { inserted: false, event: storedEvent("processed") },
    });

    const rawBody = messageBody();
    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: textReplier() },
    });

    expect(result.status).toBe(200);
    expect(result.body.data).toEqual(expect.objectContaining({ duplicates: 1 }));
    expect(bot.handleInboundWhatsAppText).not.toHaveBeenCalled();
  });

  it("retries a duplicate whose first delivery failed", async () => {
    webhookData.insertWebhookEvent.mockResolvedValue({
      status: "ok",
      data: { inserted: false, event: storedEvent("failed") },
    });

    const rawBody = messageBody();
    await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: textReplier() },
    });

    expect(bot.handleInboundWhatsAppText).toHaveBeenCalledTimes(1);
  });

  it("returns 503 and marks the event failed when the bot asks for a retry", async () => {
    bot.handleInboundWhatsAppText.mockResolvedValue({
      status: "retry",
      reason: "availability_unavailable",
    });

    const rawBody = messageBody();
    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: textReplier() },
    });

    expect(result.status).toBe(503);
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ status: "failed", error: "availability_unavailable" }),
    );
  });

  it("records a delivery status against the matching message id", async () => {
    const rawBody = statusBody("delivered");
    const now = new Date("2026-12-23T10:00:00.000Z");

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now,
      deps: { textReplier: textReplier() },
    });

    expect(result.status).toBe(200);
    expect(deliveryData.recordProviderStatus).toHaveBeenCalledWith({
      providerEventId: "wamid.OUTBOUND1:delivered",
      providerMessageId: "wamid.OUTBOUND1",
      status: "delivered",
      occurredAtIso: new Date(1766484100 * 1000).toISOString(),
      payload: {},
    });
    expect(webhookData.insertWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: "wamid.OUTBOUND1:delivered" }),
    );
  });

  it("ignores a status for an unknown message id", async () => {
    deliveryData.recordProviderStatus.mockResolvedValue({ status: "ok", data: "unmatched" });

    const rawBody = statusBody("read");
    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: textReplier() },
    });

    expect(result.status).toBe(200);
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ status: "ignored", error: "unknown_message_id" }),
    );
  });

  it("acknowledges an unknown payload shape with 200 and no writes", async () => {
    const rawBody = JSON.stringify({ object: "something_else", entry: [] });

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
    });

    expect(result.status).toBe(200);
    expect(result.body.data).toEqual({ status: "ignored", reason: "no supported events" });
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("revokes marketing when WhatsApp reports a stop preference, without replying", async () => {
    const rawBody = preferenceBody("stop");
    const replier = textReplier();

    const result = await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: replier },
    });

    expect(result.status).toBe(200);
    expect(optOut.revokeMarketingConsent).toHaveBeenCalledWith({
      mobile: "+919876543210",
      source: "whatsapp_preference",
      now: expect.any(Date),
    });
    expect(replier.sendText).not.toHaveBeenCalled();
    expect(bot.handleInboundWhatsAppText).not.toHaveBeenCalled();
  });

  it("ignores a resume preference: it is not the shop's opt-in", async () => {
    const rawBody = preferenceBody("resume");

    await handleWhatsAppWebhook({
      rawBody,
      signature: signature(rawBody),
      now: new Date(),
      deps: { textReplier: textReplier() },
    });

    expect(optOut.revokeMarketingConsent).not.toHaveBeenCalled();
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-1",
      expect.objectContaining({ status: "ignored", error: "resume_requires_opt_in" }),
    );
  });
});
