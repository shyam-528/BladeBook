import { describe, expect, it, vi } from "vitest";
import type { NotificationRequest } from "./notifier";
import { selectNotifier, selectTextReplier } from "./notifier-factory";

const REQUEST: NotificationRequest = {
  channel: "whatsapp",
  recipient: "+919876543210",
  templateCode: "a1_confirmation",
  body: "Your booking is confirmed.",
  variables: {},
  idempotencyKey: "a1_confirmation:appointment-1:2026-12-17",
};

const REAL_ENV = {
  WHATSAPP_TOKEN: "test-token",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  RESEND_API_KEY: "re_test_key",
  RESEND_FROM_EMAIL: "BladeBook <bookings@example.test>",
};

describe("selectNotifier", () => {
  it("uses the fake in development even when real credentials are present", async () => {
    const log = vi.fn();
    const notifier = selectNotifier({ NODE_ENV: "development", ...REAL_ENV }, { log });

    expect(notifier.channels).toEqual(["whatsapp", "sms", "email"]);
    await notifier.send(REQUEST);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[fake-notifier]"));
  });

  it("uses the fake in test", () => {
    const notifier = selectNotifier({ NODE_ENV: "test" }, { log: vi.fn() });

    expect(notifier.channels).toEqual(["whatsapp", "sms", "email"]);
  });

  it("builds the real adapters when configured outside development", () => {
    expect(selectNotifier({ NODE_ENV: "production", ...REAL_ENV }).channels).toEqual([
      "whatsapp",
      "email",
    ]);
    expect(
      selectNotifier({
        NODE_ENV: "production",
        WHATSAPP_TOKEN: "test-token",
        WHATSAPP_PHONE_NUMBER_ID: "1234567890",
      }).channels,
    ).toEqual(["whatsapp"]);
    expect(
      selectNotifier({
        NODE_ENV: "production",
        RESEND_API_KEY: "re_test_key",
        RESEND_FROM_EMAIL: "BladeBook <bookings@example.test>",
      }).channels,
    ).toEqual(["email"]);
  });

  it("requires both halves of a channel's configuration", () => {
    expect(
      selectNotifier({ NODE_ENV: "production", WHATSAPP_TOKEN: "test-token" }).channels,
    ).toEqual([]);
    expect(
      selectNotifier({ NODE_ENV: "production", RESEND_API_KEY: "re_test_key" }).channels,
    ).toEqual([]);
  });

  it("never selects SMS: DLT registration is not set up", () => {
    expect(selectNotifier({ NODE_ENV: "production", ...REAL_ENV }).channels).not.toContain("sms");
  });

  it("fails closed in production when nothing is configured", async () => {
    const notifier = selectNotifier({ NODE_ENV: "production" });

    expect(notifier.channels).toEqual([]);
    await expect(notifier.send(REQUEST)).resolves.toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "not_configured",
      }),
    );
  });

  it("treats an unknown environment like production, never the fake", () => {
    expect(selectNotifier({ NODE_ENV: "staging" }).channels).toEqual([]);
    expect(selectNotifier({ NODE_ENV: "staging", ...REAL_ENV }).channels).toEqual([
      "whatsapp",
      "email",
    ]);
  });
});

describe("selectTextReplier", () => {
  const TEXT = { recipient: "+919876543210", body: "Menu", idempotencyKey: "wamid.1:1" };

  it("uses the fake in development and test, with a masked log", async () => {
    const log = vi.fn();
    const development = selectTextReplier({ NODE_ENV: "development", ...REAL_ENV }, { log });

    expect(development.channels).toEqual(["whatsapp"]);
    await development.sendText(TEXT);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[fake-notifier]"));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining("Menu"));
    expect(selectTextReplier({ NODE_ENV: "test" }, { log: vi.fn() }).channels).toEqual([
      "whatsapp",
    ]);
  });

  it("builds the WhatsApp replier only when it is configured outside development", () => {
    expect(
      selectTextReplier({
        NODE_ENV: "production",
        WHATSAPP_TOKEN: "test-token",
        WHATSAPP_PHONE_NUMBER_ID: "1234567890",
      }).channels,
    ).toEqual(["whatsapp"]);
    expect(selectTextReplier({ NODE_ENV: "production" }).channels).toEqual([]);
    expect(
      selectTextReplier({ NODE_ENV: "production", WHATSAPP_TOKEN: "test-token" }).channels,
    ).toEqual([]);
  });

  it("fails closed in a production-like environment without configuration", async () => {
    const replier = selectTextReplier({ NODE_ENV: "staging" });

    expect(replier.channels).toEqual([]);
    await expect(replier.sendText(TEXT)).resolves.toEqual(
      expect.objectContaining({ status: "failed", retryable: false, code: "not_configured" }),
    );
  });
});
