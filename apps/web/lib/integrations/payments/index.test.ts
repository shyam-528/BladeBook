import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakePaymentProvider } from "./fake";
import { selectPaymentProvider } from "./index";

describe("selectPaymentProvider", () => {
  it("uses the fake in test and development when keys are missing", () => {
    expect(selectPaymentProvider({ NODE_ENV: "test" })).toBeInstanceOf(FakePaymentProvider);
    expect(selectPaymentProvider({ NODE_ENV: "development" })).toBeInstanceOf(FakePaymentProvider);
  });

  it("reuses one fake instance so dev state survives between requests", () => {
    expect(selectPaymentProvider({ NODE_ENV: "development" })).toBe(
      selectPaymentProvider({ NODE_ENV: "development" }),
    );
  });

  it("fails clearly in production without keys", () => {
    expect(() => selectPaymentProvider({ NODE_ENV: "production" })).toThrow(/RAZORPAY_KEY_ID/);
    expect(() =>
      selectPaymentProvider({ NODE_ENV: "production", RAZORPAY_KEY_ID: "only-the-id" }),
    ).toThrow(/RAZORPAY_KEY_ID/);
  });

  it("never falls back to the fake in production", () => {
    expect(() => selectPaymentProvider({ NODE_ENV: "production" })).toThrow(
      /Payments are not configured/,
    );
  });

  it("fails closed when NODE_ENV is unset or unknown", () => {
    expect(() => selectPaymentProvider({})).toThrow(/NODE_ENV/);
    expect(() => selectPaymentProvider({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("uses Razorpay when both keys are present, in every environment", () => {
    for (const NODE_ENV of ["production", "development", "test"]) {
      const provider = selectPaymentProvider({
        NODE_ENV,
        RAZORPAY_KEY_ID: "rzp_test_key_id",
        RAZORPAY_KEY_SECRET: "rzp_test_key_secret",
      });

      expect(provider.name).toBe("razorpay");
      expect(provider).not.toBeInstanceOf(FakePaymentProvider);
    }
  });

  it("treats blank keys as missing", () => {
    expect(
      selectPaymentProvider({
        NODE_ENV: "test",
        RAZORPAY_KEY_ID: "   ",
        RAZORPAY_KEY_SECRET: "   ",
      }),
    ).toBeInstanceOf(FakePaymentProvider);
  });

  it("wires the webhook secret so signatures verify", () => {
    const provider = selectPaymentProvider({
      NODE_ENV: "test",
      RAZORPAY_KEY_ID: "rzp_test_key_id",
      RAZORPAY_KEY_SECRET: "rzp_test_key_secret",
      RAZORPAY_WEBHOOK_SECRET: "rzp_test_webhook_secret",
    });
    const rawBody = JSON.stringify({ event: "payment.captured" });
    const signature = createHmac("sha256", "rzp_test_webhook_secret").update(rawBody).digest("hex");

    expect(provider.verifyWebhookSignature({ rawBody, signature })).toBe(true);
  });

  it("fails webhook verification closed when the webhook secret is missing", () => {
    const provider = selectPaymentProvider({
      NODE_ENV: "test",
      RAZORPAY_KEY_ID: "rzp_test_key_id",
      RAZORPAY_KEY_SECRET: "rzp_test_key_secret",
    });
    const rawBody = "{}";
    const signature = createHmac("sha256", "rzp_test_webhook_secret").update(rawBody).digest("hex");

    expect(provider.verifyWebhookSignature({ rawBody, signature })).toBe(false);
  });
});
