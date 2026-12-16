import { describe, expect, it, vi } from "vitest";
import { createFakeNotifier, maskMobile, type NotificationRequest } from "./notifier";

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
