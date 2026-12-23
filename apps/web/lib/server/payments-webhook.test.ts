import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentRecord, RefundRecord } from "@/lib/data/payments";
import type { WebhookEventRecord } from "@/lib/data/webhooks";

const webhookData = vi.hoisted(() => ({
  insertWebhookEvent: vi.fn(),
  updateWebhookEventStatus: vi.fn(),
}));

vi.mock("@/lib/data/webhooks", () => webhookData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
  findMessageTemplateById: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const paymentData = vi.hoisted(() => ({
  findPaymentById: vi.fn(),
  findPaymentByProviderReference: vi.fn(),
  findRefundByIdempotencyKey: vi.fn(),
  findRefundByProviderRefundId: vi.fn(),
  insertRefund: vi.fn(),
  listPaymentsByAppointment: vi.fn(),
  listRefundsByPayment: vi.fn(),
  transitionPaymentStatus: vi.fn(),
  updatePaymentProviderDetails: vi.fn(),
  updateRefundStatus: vi.fn(),
}));

vi.mock("@/lib/data/payments", () => paymentData);

const bookingData = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  findCustomerById: vi.fn(),
  findStaffName: vi.fn(),
  listAppointmentServices: vi.fn(),
  getBookingSettings: vi.fn(),
  confirmAppointmentAfterPayment: vi.fn(),
  SETTINGS_DEFAULTS: { timeZone: "Asia/Kolkata" },
}));

vi.mock("@/lib/data/booking", () => bookingData);

const deposit = vi.hoisted(() => ({ depositForCustomer: vi.fn() }));

vi.mock("@/lib/server/deposit", () => deposit);

const alternatives = vi.hoisted(() => ({ alternativesForAppointment: vi.fn() }));

vi.mock("@/lib/server/appointment-alternatives", () => alternatives);

const session = vi.hoisted(() => ({ requireSession: vi.fn() }));

vi.mock("@/lib/server/session", () => session);

const automation = vi.hoisted(() => ({ enqueueBookingConfirmation: vi.fn() }));

vi.mock("@/lib/server/booking-automation", () => automation);

const coupons = vi.hoisted(() => ({ redeemCouponAfterConfirm: vi.fn() }));

vi.mock("@/lib/server/coupons", () => coupons);

const providerSelection = vi.hoisted(() => ({ selectPaymentProvider: vi.fn() }));

vi.mock("@/lib/integrations/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/integrations/payments")>();

  return { ...actual, selectPaymentProvider: providerSelection.selectPaymentProvider };
});

import { FakePaymentProvider, signFakeWebhookBody } from "@/lib/integrations/payments/fake";
import { PaymentProviderError, type PaymentProvider } from "@/lib/integrations/payments/types";
import { handleRazorpayWebhook } from "./payments-webhook";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";
const REFUND_ID = "d0000000-0000-4000-8000-000000000091";
const EVENT_ID = "evt_1";

function payment(overrides: Partial<PaymentRecord> = {}): PaymentRecord {
  return {
    id: PAYMENT_ID,
    appointmentId: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    provider: "fake",
    providerOrderId: null,
    providerLinkId: "fake_plink_1",
    providerLinkUrl: "https://fake-payments.invalid/pay/fake_plink_1",
    providerStatus: "created",
    providerPaymentId: null,
    amountPaise: 10000,
    currency: "INR",
    status: "created",
    method: null,
    purpose: "deposit",
    idempotencyKey: `booking:${APPOINTMENT_ID}:deposit`,
    notes: {},
    capturedAt: null,
    failedAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function refundRow(overrides: Partial<RefundRecord> = {}): RefundRecord {
  return {
    id: REFUND_ID,
    paymentId: PAYMENT_ID,
    providerRefundId: "rfnd_1",
    amountPaise: 10000,
    reason: "slot_taken_after_payment",
    status: "processed",
    idempotencyKey: `refund:${PAYMENT_ID}`,
    processedAt: NOW.toISOString(),
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function eventRecord(overrides: Partial<WebhookEventRecord> = {}): WebhookEventRecord {
  return {
    id: "event-row-1",
    provider: "razorpay",
    eventId: EVENT_ID,
    eventType: "payment_link.paid",
    payload: {},
    signatureVerified: true,
    status: "received",
    processedAt: null,
    error: null,
    receivedAt: NOW.toISOString(),
    ...overrides,
  };
}

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    status: "held",
    manageTokenHash: "hash",
    holdExpiresAt: "2026-12-15T10:05:00.000Z",
    customerId: CUSTOMER_ID,
    staffId: "d0000000-0000-4000-8000-000000000003",
    startsAt: "2026-12-15T11:00:00.000Z",
    blockedUntil: "2026-12-15T11:35:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    ...overrides,
  };
}

/** A Razorpay-shaped webhook body, always with a payment entity. */
function webhookBody(event: string, payload: Record<string, unknown>): string {
  return JSON.stringify({
    entity: "event",
    account_id: "acc_test",
    event,
    contains: Object.keys(payload),
    payload,
    created_at: 1_765_000_000,
  });
}

function capturedPayload(overrides: Record<string, unknown> = {}) {
  return {
    payment_link: { entity: { id: "fake_plink_1", status: "paid" } },
    payment: {
      entity: {
        id: "fake_pay_1",
        amount: 10000,
        status: "captured",
        notes: {},
        ...overrides,
      },
    },
  };
}

function deliver(
  rawBody: string,
  options: { signature?: string | null; eventId?: string | null } = {},
) {
  return handleRazorpayWebhook({
    rawBody,
    signature: options.signature === undefined ? signFakeWebhookBody(rawBody) : options.signature,
    eventId: options.eventId === undefined ? EVENT_ID : options.eventId,
    now: NOW,
  });
}

let fake: FakePaymentProvider;

beforeEach(() => {
  vi.clearAllMocks();
  fake = new FakePaymentProvider();
  providerSelection.selectPaymentProvider.mockReturnValue(fake);

  webhookData.insertWebhookEvent.mockResolvedValue({
    status: "ok",
    data: { inserted: true, event: eventRecord() },
  });
  webhookData.updateWebhookEventStatus.mockResolvedValue({ status: "ok", data: true });

  outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });
  outboxData.findMessageTemplateById.mockResolvedValue({ status: "ok", data: null });
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });

  automation.enqueueBookingConfirmation.mockResolvedValue("enqueued");
  coupons.redeemCouponAfterConfirm.mockResolvedValue(0);

  bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  bookingData.findCustomerById.mockResolvedValue({
    status: "ok",
    data: { id: CUSTOMER_ID, fullName: "Test Customer", mobile: "+919876543210" },
  });
  bookingData.listAppointmentServices.mockResolvedValue({ status: "ok", data: [] });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.confirmAppointmentAfterPayment.mockResolvedValue({ status: "ok", data: "ok" });

  deposit.depositForCustomer.mockResolvedValue({
    depositRequired: false,
    depositPaise: 0,
    noShowsInWindow: 0,
  });
  alternatives.alternativesForAppointment.mockResolvedValue([]);
  session.requireSession.mockResolvedValue({
    status: "error",
    error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
  });

  paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: payment() });
  paymentData.findPaymentByProviderReference.mockResolvedValue({
    status: "ok",
    data: payment(),
  });
  paymentData.findRefundByIdempotencyKey.mockResolvedValue({ status: "ok", data: null });
  paymentData.findRefundByProviderRefundId.mockResolvedValue({ status: "ok", data: null });
  paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [] });
  paymentData.listRefundsByPayment.mockResolvedValue({ status: "ok", data: [] });
  paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "ok" });
  paymentData.updatePaymentProviderDetails.mockResolvedValue({ status: "ok", data: true });
  paymentData.updateRefundStatus.mockResolvedValue({ status: "ok", data: true });
  paymentData.insertRefund.mockImplementation((input: Record<string, unknown>) => ({
    status: "ok",
    data: {
      inserted: true,
      refund: refundRow({
        id: REFUND_ID,
        paymentId: input.paymentId as string,
        providerRefundId: (input.providerRefundId as string) ?? null,
        amountPaise: input.amountPaise as number,
        status: input.status as RefundRecord["status"],
        idempotencyKey: input.idempotencyKey as string,
        processedAt: (input.processedAt as string) ?? null,
      }),
    },
  }));
});

describe("signature verification", () => {
  it("accepts a valid signature and records the event", async () => {
    const rawBody = webhookBody("payment_link.paid", capturedPayload());

    const result = await deliver(rawBody);

    expect(result.status).toBe(200);
    expect(webhookData.insertWebhookEvent).toHaveBeenCalledWith({
      provider: "razorpay",
      eventId: EVENT_ID,
      eventType: "payment_link.paid",
      payload: JSON.parse(rawBody),
      signatureVerified: true,
    });
  });

  it("rejects a forged signature without touching the database", async () => {
    const rawBody = webhookBody("payment_link.paid", capturedPayload());
    const forged = signFakeWebhookBody(rawBody, "not-the-webhook-secret");

    const result = await deliver(rawBody, { signature: forged });

    expect(result.status).toBe(401);
    expect(result.body.error?.code).toBe("INVALID_SIGNATURE");
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("rejects a tampered body signed for the original bytes", async () => {
    const rawBody = webhookBody("payment_link.paid", capturedPayload());
    const signature = signFakeWebhookBody(rawBody);
    const tampered = rawBody.replace("10000", "1");

    const result = await deliver(tampered, { signature });

    expect(result.status).toBe(401);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("rejects a missing signature header", async () => {
    const rawBody = webhookBody("payment_link.paid", capturedPayload());

    const result = await deliver(rawBody, { signature: null });

    expect(result.status).toBe(401);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("rejects everything when the webhook secret is not configured", async () => {
    providerSelection.selectPaymentProvider.mockReturnValue(
      new FakePaymentProvider({ webhookSecret: "" }),
    );
    const rawBody = webhookBody("payment_link.paid", capturedPayload());

    // Even a signature computed with the empty key must not match.
    const result = await deliver(rawBody, { signature: signFakeWebhookBody(rawBody, "") });

    expect(result.status).toBe(401);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });

  it("answers 400 for a signed body that is not JSON", async () => {
    const rawBody = "not json";

    const result = await deliver(rawBody);

    expect(result.status).toBe(400);
    expect(webhookData.insertWebhookEvent).not.toHaveBeenCalled();
  });
});

describe("de-duplication", () => {
  it("processes the same event id once", async () => {
    const rawBody = webhookBody("payment_link.paid", capturedPayload());

    expect((await deliver(rawBody)).status).toBe(200);
    // One delivery reads the payment twice: settlement, then the A12 receipt.
    expect(paymentData.findPaymentById).toHaveBeenCalledTimes(2);

    webhookData.insertWebhookEvent.mockResolvedValue({
      status: "ok",
      data: { inserted: false, event: eventRecord({ status: "processed" }) },
    });

    const duplicate = await deliver(rawBody);

    expect(duplicate.status).toBe(200);
    expect(duplicate.body.data?.status).toBe("duplicate");
    expect(paymentData.findPaymentById).toHaveBeenCalledTimes(2);
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);
  });

  it("retries a delivery that failed processing", async () => {
    webhookData.insertWebhookEvent.mockResolvedValue({
      status: "ok",
      data: { inserted: false, event: eventRecord({ status: "failed" }) },
    });

    const result = await deliver(webhookBody("payment_link.paid", capturedPayload()));

    expect(result.status).toBe(200);
    expect(paymentData.findPaymentById).toHaveBeenCalled();
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({ status: "processed" }),
    );
  });

  it("derives an event id from the body when the header is missing", async () => {
    await deliver(webhookBody("payment_link.paid", capturedPayload()), { eventId: null });

    expect(webhookData.insertWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: expect.stringMatching(/^body_[0-9a-f]{64}$/) }),
    );
  });
});

describe("payment success", () => {
  it("settles payment_link.paid, confirms the hold and enqueues A12", async () => {
    const result = await deliver(webhookBody("payment_link.paid", capturedPayload()));

    expect(result.status).toBe(200);
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "captured", providerPaymentId: "fake_pay_1" }),
    );
    expect(bookingData.confirmAppointmentAfterPayment).toHaveBeenCalledWith(
      APPOINTMENT_ID,
      CUSTOMER_ID,
    );
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a12_payment_receipt:${APPOINTMENT_ID}:${PAYMENT_ID}`,
        channel: "whatsapp",
        recipient: "+919876543210",
        appointmentId: APPOINTMENT_ID,
        payload: expect.objectContaining({
          payment_id: PAYMENT_ID,
          appointmentId: APPOINTMENT_ID,
          amountPaise: 10000,
          status: "captured",
          capturedAt: NOW.toISOString(),
          receiptNumber: expect.stringMatching(/^RCPT-/),
          receiptPath: `/api/v1/payments/${PAYMENT_ID}/receipt`,
          receipt: expect.objectContaining({
            gstInvoice: false,
            note: expect.stringContaining("not a GST invoice"),
            totals: expect.objectContaining({ paidPaise: expect.any(Number) }),
          }),
        }),
      }),
    );
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({ status: "processed" }),
    );
  });

  it("is idempotent for a second delivery with another event id", async () => {
    await deliver(webhookBody("payment_link.paid", capturedPayload()));

    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "confirmed", holdExpiresAt: null }),
    });

    await deliver(webhookBody("payment_link.paid", capturedPayload()), { eventId: "evt_2" });

    expect(bookingData.confirmAppointmentAfterPayment).toHaveBeenCalledTimes(1);
    // Same deterministic key: the database would keep one row.
    const keys = outboxData.enqueueNotification.mock.calls.map(
      (call) => (call[0] as { dedupeKey: string }).dedupeKey,
    );

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it("refunds once and enqueues A13 when the hold was lost", async () => {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: `booking:${APPOINTMENT_ID}:deposit`,
      description: "Booking deposit",
    });
    const providerPaymentId = fake.markPaymentLinkPaid(link.providerLinkId);
    const row = payment({
      providerLinkId: link.providerLinkId,
      providerPaymentId,
      status: "pending",
    });

    paymentData.findPaymentByProviderReference.mockResolvedValue({ status: "ok", data: row });
    paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: row });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "expired", holdExpiresAt: null }),
    });

    const offered = [
      { startsAt: "2026-12-15T12:00:00.000Z", staffId: BARBER_ID },
      { startsAt: "2026-12-15T12:30:00.000Z", staffId: BARBER_ID },
      { startsAt: "2026-12-15T13:00:00.000Z", staffId: BARBER_ID },
      { startsAt: "2026-12-15T13:30:00.000Z", staffId: BARBER_ID },
    ];
    alternatives.alternativesForAppointment.mockResolvedValue(offered);

    const rawBody = webhookBody("payment.captured", {
      payment: { entity: { id: providerPaymentId, amount: 10000, status: "captured" } },
    });

    const result = await deliver(rawBody);

    expect(result.status).toBe(200);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: PAYMENT_ID,
        idempotencyKey: `refund:${PAYMENT_ID}`,
      }),
    );
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "refunded" }),
    );
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a13_refund:${APPOINTMENT_ID}:${REFUND_ID}`,
        payload: expect.objectContaining({
          refund_id: REFUND_ID,
          payment_id: PAYMENT_ID,
          appointmentId: APPOINTMENT_ID,
          amountPaise: 10000,
          refund_status: "processed",
          // Capped: the message offers a few times, not the whole day.
          alternatives: offered.slice(0, 3),
        }),
      }),
    );
  });

  it("does not insert a second refund when the event is replayed", async () => {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: `booking:${APPOINTMENT_ID}:deposit`,
      description: "Booking deposit",
    });
    const providerPaymentId = fake.markPaymentLinkPaid(link.providerLinkId);
    const row = payment({
      providerLinkId: link.providerLinkId,
      providerPaymentId,
      status: "pending",
    });

    paymentData.findPaymentByProviderReference.mockResolvedValue({ status: "ok", data: row });
    paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: row });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "expired", holdExpiresAt: null }),
    });

    const rawBody = webhookBody("payment.captured", {
      payment: { entity: { id: providerPaymentId, amount: 10000, status: "captured" } },
    });

    await deliver(rawBody);

    // The first attempt stored the processed refund; the replay sees it.
    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [refundRow()],
    });

    await deliver(rawBody, { eventId: "evt_2" });

    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
  });

  it("answers 503 while a required refund cannot reach the provider, then succeeds on retry", async () => {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: `booking:${APPOINTMENT_ID}:deposit`,
      description: "Booking deposit",
    });
    const providerPaymentId = fake.markPaymentLinkPaid(link.providerLinkId);
    const row = payment({
      providerLinkId: link.providerLinkId,
      providerPaymentId,
      status: "pending",
    });

    paymentData.findPaymentByProviderReference.mockResolvedValue({ status: "ok", data: row });
    paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: row });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "expired", holdExpiresAt: null }),
    });

    const down: PaymentProvider = {
      name: fake.name,
      createPaymentLink: fake.createPaymentLink.bind(fake),
      createOrder: fake.createOrder.bind(fake),
      getPaymentStatus: fake.getPaymentStatus.bind(fake),
      refund: vi
        .fn()
        .mockRejectedValue(new PaymentProviderError("network_error", "down", { retryable: true })),
      verifyWebhookSignature: fake.verifyWebhookSignature.bind(fake),
      verifyPaymentLinkCallback: fake.verifyPaymentLinkCallback.bind(fake),
      listPaymentsForDay: fake.listPaymentsForDay.bind(fake),
      listRefundsForDay: fake.listRefundsForDay.bind(fake),
    };

    providerSelection.selectPaymentProvider.mockReturnValue(down);

    const rawBody = webhookBody("payment.captured", {
      payment: { entity: { id: providerPaymentId, amount: 10000, status: "captured" } },
    });

    const first = await deliver(rawBody);

    expect(first.status).toBe(503);
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({ status: "failed" }),
    );
    // The intent row was stored before the provider call failed.
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);

    providerSelection.selectPaymentProvider.mockReturnValue(fake);
    webhookData.insertWebhookEvent.mockResolvedValue({
      status: "ok",
      data: { inserted: false, event: eventRecord({ status: "failed" }) },
    });
    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [refundRow({ status: "pending", providerRefundId: null, processedAt: null })],
    });

    const retry = await deliver(rawBody);

    expect(retry.status).toBe(200);
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
  });
});

describe("payment failure", () => {
  it("never regresses a captured payment", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured", providerPaymentId: "pay_1" }),
    });

    const result = await deliver(
      webhookBody("payment.failed", {
        payment: { entity: { id: "pay_1", status: "failed" } },
      }),
    );

    expect(result.status).toBe(200);
    expect(paymentData.transitionPaymentStatus).not.toHaveBeenCalled();
    expect(paymentData.updatePaymentProviderDetails).not.toHaveBeenCalled();
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({ status: "ignored" }),
    );
  });

  it("keeps a payment link row open and only records the provider status", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "pending", providerLinkId: "plink_1" }),
    });

    const result = await deliver(
      webhookBody("payment.failed", {
        payment: { entity: { id: "pay_2", status: "failed" } },
      }),
    );

    expect(result.status).toBe(200);
    expect(paymentData.transitionPaymentStatus).not.toHaveBeenCalled();
    expect(paymentData.updatePaymentProviderDetails).toHaveBeenCalledWith(PAYMENT_ID, {
      providerStatus: "failed",
    });
  });

  it("marks an order-based attempt failed", async () => {
    const row = payment({ providerLinkId: null, providerOrderId: "order_1", status: "created" });

    paymentData.findPaymentByProviderReference.mockImplementation(
      (reference: { providerOrderId?: string; providerPaymentId?: string }) =>
        reference.providerOrderId === "order_1"
          ? Promise.resolve({ status: "ok", data: row })
          : Promise.resolve({ status: "ok", data: null }),
    );

    const result = await deliver(
      webhookBody("payment.failed", {
        payment: { entity: { id: "pay_3", order_id: "order_1", status: "failed" } },
      }),
    );

    expect(result.status).toBe(200);
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ id: PAYMENT_ID, to: "failed", providerPaymentId: "pay_3" }),
    );
  });
});

describe("refunds", () => {
  it("records a provider refund and advances the payment", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured", providerPaymentId: "pay_9" }),
    });

    const result = await deliver(
      webhookBody("refund.processed", {
        refund: {
          entity: { id: "rfnd_9", payment_id: "pay_9", amount: 10000, status: "processed" },
        },
        payment: { entity: { id: "pay_9", captured: true, amount_refunded: 10000 } },
      }),
      { eventId: "evt_refund_1" },
    );

    expect(result.status).toBe(200);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        providerRefundId: "rfnd_9",
        amountPaise: 10000,
        status: "processed",
        idempotencyKey: "provider:rfnd_9",
      }),
    );
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "refunded" }),
    );
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: expect.stringContaining("a13_refund:"),
        payload: expect.objectContaining({
          refund_status: "processed",
          amountPaise: 10000,
          providerRefundId: "rfnd_9",
        }),
      }),
    );

    // A plain refund was not caused by a lost slot: nothing to offer.
    const enqueued = outboxData.enqueueNotification.mock.calls[0]?.[0] as {
      payload: Record<string, unknown>;
    };

    expect(enqueued.payload).not.toHaveProperty("alternatives");
  });

  it("marks a partial refund partially_refunded", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured", providerPaymentId: "pay_9" }),
    });

    await deliver(
      webhookBody("refund.processed", {
        refund: {
          entity: { id: "rfnd_9", payment_id: "pay_9", amount: 4000, status: "processed" },
        },
        payment: { entity: { id: "pay_9", captured: true, amount_refunded: 4000 } },
      }),
    );

    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "partially_refunded" }),
    );
  });

  it("does not regress a payment when a refund arrives before the capture", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "created", providerPaymentId: "pay_9" }),
    });
    paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "invalid" });

    const result = await deliver(
      webhookBody("refund.processed", {
        refund: {
          entity: { id: "rfnd_9", payment_id: "pay_9", amount: 10000, status: "processed" },
        },
        payment: { entity: { id: "pay_9", captured: true, amount_refunded: 10000 } },
      }),
    );

    expect(result.status).toBe(200);
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "refunded" }),
    );
    // The refund is still recorded and announced; the payment status stays.
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);
  });

  it("ignores Razorpay's auto-refund of an uncaptured payment", async () => {
    const result = await deliver(
      webhookBody("refund.created", {
        refund: {
          entity: { id: "rfnd_auto", payment_id: "pay_9", amount: 100, status: "processed" },
        },
        payment: { entity: { id: "pay_9", captured: false, amount_refunded: 100 } },
      }),
    );

    expect(result.status).toBe(200);
    expect(paymentData.findPaymentByProviderReference).not.toHaveBeenCalled();
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });

  it("adopts a pending refund row that has no provider id yet", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured", providerPaymentId: "pay_9" }),
    });
    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [refundRow({ id: "refund-row-1", providerRefundId: null, status: "pending" })],
    });

    await deliver(
      webhookBody("refund.processed", {
        refund: {
          entity: { id: "rfnd_9", payment_id: "pay_9", amount: 10000, status: "processed" },
        },
        payment: { entity: { id: "pay_9", captured: true, amount_refunded: 10000 } },
      }),
    );

    expect(paymentData.updateRefundStatus).toHaveBeenCalledWith(
      "refund-row-1",
      expect.objectContaining({ status: "processed", providerRefundId: "rfnd_9" }),
    );
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });
});

describe("permanent failures and unknown events", () => {
  it("records an amount mismatch without settling", async () => {
    const result = await deliver(
      webhookBody("payment.captured", {
        payment: { entity: { id: "fake_pay_1", amount: 9999, status: "captured" } },
      }),
    );

    expect(result.status).toBe(200);
    expect(result.body.data?.status).toBe("failed");
    expect(paymentData.findPaymentById).not.toHaveBeenCalled();
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("amount mismatch"),
      }),
    );
  });

  it("ignores an unknown event type but records it", async () => {
    const result = await deliver(
      webhookBody("payment.authorized", {
        payment: { entity: { id: "pay_1", amount: 10000 } },
      }),
    );

    expect(result.status).toBe(200);
    expect(result.body.data?.status).toBe("ignored");
    expect(paymentData.findPaymentByProviderReference).not.toHaveBeenCalled();
    expect(webhookData.updateWebhookEventStatus).toHaveBeenCalledWith(
      "event-row-1",
      expect.objectContaining({ status: "ignored" }),
    );
  });

  it("ignores a payment event that matches no stored payment", async () => {
    paymentData.findPaymentByProviderReference.mockResolvedValue({
      status: "ok",
      data: null,
    });

    const result = await deliver(
      webhookBody("payment.captured", {
        payment: { entity: { id: "pay_unknown", amount: 10000, status: "captured" } },
      }),
    );

    expect(result.status).toBe(200);
    expect(result.body.data?.status).toBe("ignored");
    expect(paymentData.findPaymentById).not.toHaveBeenCalled();
  });
});
