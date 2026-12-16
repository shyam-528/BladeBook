import { describe, expect, it } from "vitest";
import {
  FAKE_KEY_SECRET,
  FAKE_WEBHOOK_SECRET,
  FakePaymentProvider,
  signFakePaymentLinkCallback,
  signFakeWebhookBody,
} from "./fake";
import { PaymentProviderError } from "./types";

function provider(): FakePaymentProvider {
  return new FakePaymentProvider();
}

describe("FakePaymentProvider", () => {
  it("creates deterministic links in integer paise", async () => {
    const fake = provider();
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: "pay-key-1",
      description: "Deposit for appointment 1",
    });

    expect(link).toEqual({
      provider: "fake",
      providerLinkId: "fake_plink_1",
      shortUrl: "https://fake-payments.invalid/pay/fake_plink_1",
      status: "created",
      amountPaise: 10000,
      currency: "INR",
    });

    const second = await fake.createPaymentLink({
      amountPaise: 20000,
      purpose: "full",
      idempotencyKey: "pay-key-2",
      description: "Full payment",
    });

    expect(second.providerLinkId).toBe("fake_plink_2");
  });

  it("returns the same link for a repeated idempotency key", async () => {
    const fake = provider();
    const input = {
      amountPaise: 10000,
      purpose: "deposit" as const,
      idempotencyKey: "same-key",
      description: "Deposit",
    };

    const first = await fake.createPaymentLink(input);
    const second = await fake.createPaymentLink(input);

    expect(second.providerLinkId).toBe(first.providerLinkId);
    expect(fake.createdLinks()).toHaveLength(1);
  });

  it("rejects reusing a key with a different amount", async () => {
    const fake = provider();
    await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: "reused",
      description: "Deposit",
    });

    await expect(
      fake.createPaymentLink({
        amountPaise: 20000,
        purpose: "full",
        idempotencyKey: "reused",
        description: "Different amount",
      }),
    ).rejects.toBeInstanceOf(PaymentProviderError);
  });

  it("rejects non-integer, zero and negative amounts without touching state", async () => {
    const fake = provider();

    for (const amountPaise of [0, -100, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        fake.createPaymentLink({
          amountPaise,
          purpose: "full",
          idempotencyKey: `bad-${amountPaise}`,
          description: "Bad amount",
        }),
      ).rejects.toMatchObject({ code: "invalid_amount" });
    }

    expect(fake.createdLinks()).toHaveLength(0);
  });

  it("rejects an empty idempotency key", async () => {
    await expect(
      provider().createPaymentLink({
        amountPaise: 10000,
        purpose: "full",
        idempotencyKey: "  ",
        description: "No key",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("reports a link as created until it is paid", async () => {
    const fake = provider();
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: "status-key",
      description: "Deposit",
    });

    const before = await fake.getPaymentStatus({ providerLinkId: link.providerLinkId });

    expect(before.status).toBe("created");
    expect(before.providerStatus).toBe("created");

    const paymentId = fake.markPaymentLinkPaid(link.providerLinkId);

    const afterLink = await fake.getPaymentStatus({ providerLinkId: link.providerLinkId });
    const afterPayment = await fake.getPaymentStatus({ providerPaymentId: paymentId });

    expect(afterLink.status).toBe("captured");
    expect(afterPayment.status).toBe("captured");
    expect(afterPayment.amountPaise).toBe(10000);
  });

  it("refunds partially, then fully, and refuses to over-refund", async () => {
    const fake = provider();
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "full",
      idempotencyKey: "refund-key",
      description: "Payment",
    });
    const paymentId = fake.markPaymentLinkPaid(link.providerLinkId);

    const partial = await fake.refund({
      providerPaymentId: paymentId,
      amountPaise: 4000,
      idempotencyKey: "refund-1",
    });

    expect(partial.status).toBe("processed");
    expect(partial.amountPaise).toBe(4000);
    expect((await fake.getPaymentStatus({ providerPaymentId: paymentId })).status).toBe(
      "partially_refunded",
    );

    await fake.refund({
      providerPaymentId: paymentId,
      amountPaise: 6000,
      idempotencyKey: "refund-2",
    });

    expect((await fake.getPaymentStatus({ providerPaymentId: paymentId })).status).toBe("refunded");

    await expect(
      fake.refund({ providerPaymentId: paymentId, amountPaise: 100, idempotencyKey: "refund-3" }),
    ).rejects.toMatchObject({ code: "invalid_amount" });
  });

  it("makes refunds idempotent", async () => {
    const fake = provider();
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "full",
      idempotencyKey: "refund-idem-link",
      description: "Payment",
    });
    const paymentId = fake.markPaymentLinkPaid(link.providerLinkId);
    const input = {
      providerPaymentId: paymentId,
      amountPaise: 4000,
      idempotencyKey: "refund-same",
    };

    const first = await fake.refund(input);
    const second = await fake.refund(input);

    expect(second.providerRefundId).toBe(first.providerRefundId);
    expect(
      (await fake.getPaymentStatus({ providerPaymentId: paymentId })).amountRefundedPaise,
    ).toBe(4000);

    await expect(fake.refund({ ...input, amountPaise: 5000 })).rejects.toMatchObject({
      code: "invalid_request",
    });
  });

  it("verifies webhook signatures against the raw body", () => {
    const fake = provider();
    const rawBody = JSON.stringify({ event: "payment.captured", payload: { id: "pay_1" } });
    const signature = signFakeWebhookBody(rawBody);

    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(fake.verifyWebhookSignature({ rawBody, signature })).toBe(true);
    expect(fake.verifyWebhookSignature({ rawBody, signature: signature.toUpperCase() })).toBe(true);
    expect(fake.verifyWebhookSignature({ rawBody, signature: null })).toBe(false);
    expect(fake.verifyWebhookSignature({ rawBody, signature: "" })).toBe(false);
    expect(fake.verifyWebhookSignature({ rawBody, signature: "not-hex" })).toBe(false);

    // A re-serialised body has different bytes and must fail.
    const tampered = JSON.stringify(JSON.parse(rawBody), null, 2);

    expect(fake.verifyWebhookSignature({ rawBody: tampered, signature })).toBe(false);
  });

  it("rejects a signature made with another secret", () => {
    const fake = provider();
    const rawBody = "{}";
    const signature = signFakeWebhookBody(rawBody, "some-other-secret");

    expect(fake.verifyWebhookSignature({ rawBody, signature })).toBe(false);
  });

  it("fails closed when the webhook or key secret is empty", () => {
    const noSecrets = new FakePaymentProvider({ webhookSecret: "", keySecret: "" });
    const rawBody = "{}";

    // Even a signature computed with the empty key is rejected.
    expect(
      noSecrets.verifyWebhookSignature({
        rawBody,
        signature: signFakeWebhookBody(rawBody, ""),
      }),
    ).toBe(false);
    expect(
      noSecrets.verifyPaymentLinkCallback({
        paymentLinkId: "plink_1",
        paymentLinkReferenceId: "ref_1",
        paymentLinkStatus: "paid",
        paymentId: "pay_1",
        signature: signFakePaymentLinkCallback(
          {
            paymentLinkId: "plink_1",
            paymentLinkReferenceId: "ref_1",
            paymentLinkStatus: "paid",
            paymentId: "pay_1",
          },
          "",
        ),
      }),
    ).toBe(false);
  });

  it("honours an overridden webhook secret", () => {
    const fake = new FakePaymentProvider({ webhookSecret: "custom-fake-secret" });
    const rawBody = "{}";

    expect(
      fake.verifyWebhookSignature({
        rawBody,
        signature: signFakeWebhookBody(rawBody, "custom-fake-secret"),
      }),
    ).toBe(true);
    expect(
      fake.verifyWebhookSignature({
        rawBody,
        signature: signFakeWebhookBody(rawBody, FAKE_WEBHOOK_SECRET),
      }),
    ).toBe(false);
  });

  it("verifies payment-link callback signatures", () => {
    const fake = provider();
    const params = {
      paymentLinkId: "plink_1",
      paymentLinkReferenceId: "ref_1",
      paymentLinkStatus: "paid",
      paymentId: "pay_1",
    };
    const signature = signFakePaymentLinkCallback(params);

    expect(fake.verifyPaymentLinkCallback({ ...params, signature })).toBe(true);
    expect(
      fake.verifyPaymentLinkCallback({ ...params, paymentLinkStatus: "cancelled", signature }),
    ).toBe(false);
    expect(fake.verifyPaymentLinkCallback({ ...params, signature: null })).toBe(false);
    expect(signFakePaymentLinkCallback(params, "another-secret")).not.toBe(signature);
    expect(FAKE_KEY_SECRET.length).toBeGreaterThan(0);
  });
});

describe("FakePaymentProvider reconciliation lists", () => {
  const DAY_ONE = {
    from: new Date("2026-01-01T00:00:00.000Z"),
    to: new Date("2026-01-02T00:00:00.000Z"),
  };
  const DAY_TWO = {
    from: new Date("2026-01-02T00:00:00.000Z"),
    to: new Date("2026-01-03T00:00:00.000Z"),
  };

  async function paidLink(fake: FakePaymentProvider, key: string) {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: key,
      description: "Deposit",
    });

    return { link, paymentId: fake.markPaymentLinkPaid(link.providerLinkId) };
  }

  it("lists a day's payments with amounts, status and link id", async () => {
    const fake = provider();
    const { link, paymentId } = await paidLink(fake, "list-1");

    expect(await fake.listPaymentsForDay(DAY_ONE)).toEqual([
      {
        providerPaymentId: paymentId,
        amountPaise: 10000,
        amountRefundedPaise: 0,
        status: "captured",
        providerStatus: "captured",
        createdAt: "2026-01-01T00:00:00.000Z",
        currency: "INR",
        linkId: link.providerLinkId,
      },
    ]);
  });

  it("lists a day's refunds with their parent payment id", async () => {
    const fake = provider();
    const { paymentId } = await paidLink(fake, "list-refund");
    const refund = await fake.refund({
      providerPaymentId: paymentId,
      amountPaise: 4000,
      idempotencyKey: "refund-list",
    });

    expect(await fake.listRefundsForDay(DAY_ONE)).toEqual([
      {
        providerRefundId: refund.providerRefundId,
        providerPaymentId: paymentId,
        amountPaise: 4000,
        status: "processed",
        providerStatus: "processed",
        createdAt: "2026-01-01T00:00:00.000Z",
        currency: "INR",
      },
    ]);
    expect((await fake.listPaymentsForDay(DAY_ONE))[0]?.status).toBe("partially_refunded");
  });

  it("filters strictly by the window and follows setNow", async () => {
    const fake = provider();
    await paidLink(fake, "day-1");
    fake.setNow(new Date("2026-01-02T00:00:00.000Z"));
    await paidLink(fake, "day-2");

    expect(await fake.listPaymentsForDay(DAY_ONE)).toHaveLength(1);
    expect(await fake.listPaymentsForDay(DAY_TWO)).toHaveLength(1);
    expect(
      await fake.listPaymentsForDay({ ...DAY_ONE, to: new Date("2026-01-01T00:00:00.001Z") }),
    ).toHaveLength(1);
  });

  it("rejects an empty or reversed window", async () => {
    const fake = provider();
    const reversed = { from: DAY_TWO.from, to: DAY_ONE.from };

    await expect(fake.listPaymentsForDay(reversed)).rejects.toMatchObject({
      code: "invalid_request",
    });
    await expect(fake.listRefundsForDay(reversed)).rejects.toMatchObject({
      code: "invalid_request",
    });
  });
});
