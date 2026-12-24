import { describe, expect, it, vi } from "vitest";
import {
  createClosedNotifier,
  createCompositeNotifier,
  createFakeNotifier,
  maskMobile,
  sendOtpMessage,
  type NotificationRequest,
  type Notifier,
} from "./notifier";

function request(overrides: Partial<NotificationRequest> = {}): NotificationRequest {
  return {
    channel: "whatsapp",
    recipient: "+919876543210",
    templateCode: "a12_payment_receipt",
    body: "Your payment was received.",
    variables: { paymentId: "payment-1" },
    idempotencyKey: "a12_payment_receipt:appointment-1:payment-1",
    ...overrides,
  };
}

it("keeps OTP values and full mobile numbers out of development logs", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    await sendOtpMessage({ mobile: "+919876543210", code: "000000" });
    expect(log.mock.calls).toEqual([["[fake-notifier] OTP for *********3210"]]);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
});

describe("maskMobile", () => {
  it("keeps only the last four digits", () => {
    expect(maskMobile("+919876543210")).toBe(`${"*".repeat(9)}3210`);
    expect(maskMobile("1234")).toBe("****");
  });
});

describe("createFakeNotifier", () => {
  it("logs a masked line and returns a provider id in development", async () => {
    const log = vi.fn();
    const notifier = createFakeNotifier({ environment: "development", log });

    await expect(notifier.send(request())).resolves.toEqual({
      status: "sent",
      providerMessageId: "fake-1",
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`${"*".repeat(9)}3210`));
    expect(log.mock.calls[0]?.[0]).not.toContain("9876543210");
  });

  it("never logs the rendered body or a token URL (channel/template/suffix/status only)", async () => {
    const log = vi.fn();
    const notifier = createFakeNotifier({ environment: "development", log });
    const tokenUrl =
      "Add to calendar: https://example.test/api/v1/bookings/appointment-1/calendar.ics?token=raw-secret";

    await notifier.send(
      request({
        templateCode: "a1_booking_confirmation",
        body: `Hi Asha, confirmed. ${tokenUrl}`,
        variables: { calendar_line: tokenUrl },
      }),
    );

    const line = log.mock.calls[0]?.[0] as string;

    expect(line).toContain("whatsapp");
    expect(line).toContain("a1_booking_confirmation");
    expect(line).toContain(`${"*".repeat(9)}3210`);
    expect(line).toContain("status=sent");
    expect(line).not.toContain("raw-secret");
    expect(line).not.toContain("calendar.ics");
    expect(line).not.toContain("Hi Asha");
    expect(line).not.toContain("9876543210");
  });

  it("returns the first provider id for a repeated idempotency key", async () => {
    const log = vi.fn();
    const notifier = createFakeNotifier({ environment: "test", log });

    const first = await notifier.send(request());
    const second = await notifier.send(request());

    expect(first).toEqual(second);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("fails closed in production: no channels, no pretend send", async () => {
    const log = vi.fn();
    const notifier = createFakeNotifier({ environment: "production", log });

    expect(notifier.channels).toEqual([]);
    await expect(notifier.send(request())).resolves.toEqual({
      status: "failed",
      retryable: false,
      error: "No messaging adapter is configured.",
    });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("createCompositeNotifier", () => {
  it("unions the adapters' channels and dispatches to the first matching adapter", async () => {
    const emailSend = vi.fn(async () => ({
      status: "sent" as const,
      providerMessageId: "email-1",
    }));
    const email: Notifier = { channels: ["email"], send: emailSend };
    const composite = createCompositeNotifier([
      {
        channels: ["whatsapp"],
        send: vi.fn(async () => ({ status: "sent" as const, providerMessageId: "wa-1" })),
      },
      email,
    ]);

    expect(composite.channels).toEqual(["whatsapp", "email"]);
    await expect(composite.send(request({ channel: "email" }))).resolves.toEqual({
      status: "sent",
      providerMessageId: "email-1",
    });
    expect(emailSend).toHaveBeenCalledTimes(1);
  });

  it("fails permanently for a channel no adapter declares", async () => {
    const composite = createCompositeNotifier([
      {
        channels: ["whatsapp"],
        send: vi.fn(async () => ({ status: "sent" as const, providerMessageId: "wa-1" })),
      },
    ]);

    await expect(composite.send(request({ channel: "email" }))).resolves.toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "channel_not_configured",
      }),
    );
  });
});

describe("createClosedNotifier", () => {
  it("declares nothing and fails every send permanently", async () => {
    const notifier = createClosedNotifier();

    expect(notifier.channels).toEqual([]);
    await expect(notifier.send(request())).resolves.toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "not_configured",
      }),
    );
  });
});
