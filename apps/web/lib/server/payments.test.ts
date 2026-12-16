import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken } from "./manage-token";
import type { ServiceResult } from "./errors";
import type { PaymentRecord } from "@/lib/data/payments";

const bookingData = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  findCustomerById: vi.fn(),
  findStaffName: vi.fn(),
  listAppointmentServices: vi.fn(),
  getBookingSettings: vi.fn(),
  attachCustomerToHold: vi.fn(),
  extendHoldForPayment: vi.fn(),
  confirmAppointmentAfterPayment: vi.fn(),
  SETTINGS_DEFAULTS: { timeZone: "Asia/Kolkata" },
}));

vi.mock("@/lib/data/booking", () => bookingData);

const paymentData = vi.hoisted(() => ({
  findPaymentById: vi.fn(),
  findPaymentByIdempotencyKey: vi.fn(),
  findRefundByIdempotencyKey: vi.fn(),
  insertPayment: vi.fn(),
  insertRefund: vi.fn(),
  listPaymentsByAppointment: vi.fn(),
  listRefundsByPayment: vi.fn(),
  transitionPaymentStatus: vi.fn(),
  updateRefundStatus: vi.fn(),
}));

vi.mock("@/lib/data/payments", () => paymentData);

const deposit = vi.hoisted(() => ({ depositForCustomer: vi.fn() }));

vi.mock("@/lib/server/deposit", () => deposit);

const alternatives = vi.hoisted(() => ({ alternativesForAppointment: vi.fn() }));

vi.mock("@/lib/server/appointment-alternatives", () => alternatives);

const session = vi.hoisted(() => ({ requireSession: vi.fn() }));

vi.mock("@/lib/server/session", () => session);

const providerSelection = vi.hoisted(() => ({ selectPaymentProvider: vi.fn() }));

vi.mock("@/lib/integrations/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/integrations/payments")>();

  return { ...actual, selectPaymentProvider: providerSelection.selectPaymentProvider };
});

import { FakePaymentProvider } from "@/lib/integrations/payments/fake";
import { PaymentProviderError } from "@/lib/integrations/payments/types";
import {
  checkPaymentCallback,
  getPaymentById,
  getPaymentReceipt,
  initiatePaymentForAppointment,
  refundForCancellation,
  settlePaymentSuccess,
  startPaymentForHeldAppointment,
} from "./payments";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const TOKEN = "booking-manage-token";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";
const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";
const REFUND_ID = "d0000000-0000-4000-8000-000000000091";
const ALTERNATIVE = { startsAt: "2026-12-15T12:00:00.000Z", staffId: BARBER_ID };

const SETTINGS = {
  timeZone: "Asia/Kolkata",
  slotStepMinutes: 15,
  cleanupBufferMinutes: 5,
  bookAheadDays: 30,
  minNoticeMinutes: 30,
  holdMinutes: 5,
  freeCancelHours: 2,
  depositPaise: 10000,
  depositAfterNoShows: 2,
  depositNoShowWindowDays: 90,
  waitlistClaimMinutes: 15,
  maxUpcomingBookingsPerMobile: 2,
  prepayRequired: false,
};

const CUSTOMER = { id: CUSTOMER_ID, fullName: "Test Customer", mobile: "+919876543210" };

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: HOLD_ID,
    status: "held",
    manageTokenHash: hashManageToken(TOKEN),
    holdExpiresAt: "2026-12-15T10:05:00.000Z",
    customerId: CUSTOMER_ID,
    staffId: BARBER_ID,
    startsAt: "2026-12-15T11:00:00.000Z",
    blockedUntil: "2026-12-15T11:35:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    ...overrides,
  };
}

function payment(overrides: Partial<PaymentRecord> = {}): PaymentRecord {
  return {
    id: PAYMENT_ID,
    appointmentId: HOLD_ID,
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
    idempotencyKey: `booking:${HOLD_ID}:deposit`,
    notes: {},
    capturedAt: null,
    failedAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function errorCode(result: ServiceResult<unknown>): string | null {
  return result.status === "error" ? result.error.code : null;
}

let fake: FakePaymentProvider;

beforeEach(() => {
  vi.clearAllMocks();
  fake = new FakePaymentProvider();
  providerSelection.selectPaymentProvider.mockReturnValue(fake);

  bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  bookingData.findCustomerById.mockResolvedValue({ status: "ok", data: CUSTOMER });
  bookingData.getBookingSettings.mockResolvedValue({ status: "ok", data: SETTINGS });
  bookingData.listAppointmentServices.mockResolvedValue({ status: "ok", data: [] });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  bookingData.attachCustomerToHold.mockResolvedValue({ status: "ok", data: true });
  bookingData.extendHoldForPayment.mockResolvedValue({
    status: "ok",
    data: "2026-12-15T10:05:00.000Z",
  });
  bookingData.confirmAppointmentAfterPayment.mockResolvedValue({ status: "ok", data: "ok" });

  deposit.depositForCustomer.mockResolvedValue({
    depositRequired: false,
    depositPaise: 0,
    noShowsInWindow: 0,
  });
  alternatives.alternativesForAppointment.mockResolvedValue([ALTERNATIVE]);

  session.requireSession.mockResolvedValue({
    status: "error",
    error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
  });

  paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: null });
  paymentData.findPaymentByIdempotencyKey.mockResolvedValue({ status: "ok", data: null });
  paymentData.findRefundByIdempotencyKey.mockResolvedValue({ status: "ok", data: null });
  paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [] });
  paymentData.listRefundsByPayment.mockResolvedValue({ status: "ok", data: [] });
  paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "ok" });
  paymentData.updateRefundStatus.mockResolvedValue({ status: "ok", data: true });
  paymentData.insertPayment.mockImplementation((input: Record<string, unknown>) => ({
    status: "ok",
    data: {
      inserted: true,
      payment: payment({
        provider: input.provider as string,
        providerLinkId: input.providerLinkId as string,
        providerLinkUrl: input.providerLinkUrl as string,
        amountPaise: input.amountPaise as number,
        purpose: input.purpose as PaymentRecord["purpose"],
        idempotencyKey: input.idempotencyKey as string,
      }),
    },
  }));
  paymentData.insertRefund.mockImplementation((input: Record<string, unknown>) => ({
    status: "ok",
    data: {
      inserted: true,
      refund: {
        id: REFUND_ID,
        paymentId: input.paymentId as string,
        providerRefundId: (input.providerRefundId as string) ?? null,
        amountPaise: input.amountPaise as number,
        reason: (input.reason as string) ?? null,
        status: input.status,
        idempotencyKey: input.idempotencyKey as string,
        processedAt: (input.processedAt as string) ?? null,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    },
  }));
});

describe("startPaymentForHeldAppointment", () => {
  it("asks for nothing when paying at the shop (the default)", async () => {
    const result = await startPaymentForHeldAppointment({
      appointment: appointment(),
      customer: CUSTOMER,
      now: NOW,
    });

    expect(result).toEqual({ status: "ok", data: null });
    expect(fake.createdLinks()).toHaveLength(0);
    expect(bookingData.extendHoldForPayment).not.toHaveBeenCalled();
  });

  it("charges the A8 deposit, extends the hold and returns the hosted link", async () => {
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });

    const summary = ok(
      await startPaymentForHeldAppointment({
        appointment: appointment(),
        customer: CUSTOMER,
        now: NOW,
      }),
    );

    expect(summary).toMatchObject({
      amountPaise: 10000,
      purpose: "deposit",
      status: "created",
      expiresAt: "2026-12-15T10:05:00.000Z",
    });
    expect(summary?.providerLinkUrl).toMatch(/fake-payments\.invalid/);
    expect(bookingData.extendHoldForPayment).toHaveBeenCalledWith(
      HOLD_ID,
      "2026-12-15T10:05:00.000Z",
    );
    expect(bookingData.attachCustomerToHold).toHaveBeenCalledWith(HOLD_ID, CUSTOMER_ID);
    expect(fake.createdLinks()).toHaveLength(1);
    expect(fake.createdLinks()[0]?.amountPaise).toBe(10000);
  });

  it("charges the full price when the prepay policy is on", async () => {
    bookingData.getBookingSettings.mockResolvedValue({
      status: "ok",
      data: { ...SETTINGS, prepayRequired: true },
    });

    const summary = ok(
      await startPaymentForHeldAppointment({
        appointment: appointment(),
        customer: CUSTOMER,
        now: NOW,
      }),
    );

    expect(summary).toMatchObject({ amountPaise: 20000, purpose: "full" });
  });

  it("reuses the open payment instead of creating a second provider link", async () => {
    paymentData.listPaymentsByAppointment.mockResolvedValue({
      status: "ok",
      data: [payment({ status: "pending" })],
    });

    const result = await startPaymentForHeldAppointment({
      appointment: appointment(),
      customer: CUSTOMER,
      now: NOW,
    });

    expect(result.status).toBe("ok");
    expect(fake.createdLinks()).toHaveLength(0);
  });
});

describe("initiatePaymentForAppointment", () => {
  it("returns the same payment row and one provider link on repeated calls", async () => {
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });

    const first = ok(
      await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW),
    );

    expect(first.created).toBe(true);

    const stored = payment({ idempotencyKey: `booking:${HOLD_ID}:deposit` });

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [stored] });

    const second = ok(
      await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW),
    );

    expect(second.created).toBe(false);
    expect(second.paymentId).toBe(stored.id);
    expect(fake.createdLinks()).toHaveLength(1);
  });

  it("answers a wrong manage token exactly like an unknown booking", async () => {
    const result = await initiatePaymentForAppointment(
      "wrong-token",
      { appointmentId: HOLD_ID },
      NOW,
    );

    expect(errorCode(result)).toBe("BOOKING_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
    expect(fake.createdLinks()).toHaveLength(0);
  });

  it("accepts the owning customer's session token", async () => {
    session.requireSession.mockResolvedValue({
      status: "ok",
      data: {
        customer: CUSTOMER,
        token: { sub: CUSTOMER_ID },
      },
    });
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });

    const result = await initiatePaymentForAppointment(
      "session-token",
      { appointmentId: HOLD_ID },
      NOW,
    );

    expect(result.status).toBe("ok");
  });

  it("refuses an anonymous hold that has not passed OTP", async () => {
    bookingData.findCustomerById.mockResolvedValue({
      status: "ok",
      data: { ...CUSTOMER, mobile: "0000000000" },
    });

    const result = await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW);

    expect(errorCode(result)).toBe("BOOKING_NOT_CONFIRMABLE");
    expect(fake.createdLinks()).toHaveLength(0);
  });

  it("answers a pay-at-shop booking with PAYMENT_NOT_REQUIRED", async () => {
    const result = await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW);

    expect(errorCode(result)).toBe("PAYMENT_NOT_REQUIRED");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
  });

  it("answers an expired hold with 409 and alternatives", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ holdExpiresAt: "2026-12-15T09:59:00.000Z" }),
    });

    const result = await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW);

    expect(errorCode(result)).toBe("HOLD_EXPIRED");
    expect(result.status === "error" ? result.error.details : null).toEqual({
      alternatives: [ALTERNATIVE],
    });
    expect(fake.createdLinks()).toHaveLength(0);
  });
});

describe("provider failure handling", () => {
  it("answers a retryable provider failure with 503 PAYMENT_UNAVAILABLE", async () => {
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });
    providerSelection.selectPaymentProvider.mockReturnValue({
      ...fake,
      createPaymentLink: vi
        .fn()
        .mockRejectedValue(
          new PaymentProviderError("network_error", "down", { retryable: true }),
        ),
    });

    const result = await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW);

    expect(errorCode(result)).toBe("PAYMENT_UNAVAILABLE");
    expect(result.status === "error" ? result.error.status : null).toBe(503);
  });

  it("answers a rejected request with 502 PAYMENT_FAILED", async () => {
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });
    providerSelection.selectPaymentProvider.mockReturnValue({
      ...fake,
      createPaymentLink: vi
        .fn()
        .mockRejectedValue(
          new PaymentProviderError("invalid_request", "bad key", { retryable: false }),
        ),
    });

    const result = await initiatePaymentForAppointment(TOKEN, { appointmentId: HOLD_ID }, NOW);

    expect(errorCode(result)).toBe("PAYMENT_FAILED");
    expect(result.status === "error" ? result.error.status : null).toBe(502);
  });
});

describe("status reads never mark a payment paid", () => {
  it("returns the stored status from GET /payments/[id]", async () => {
    paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: payment() });

    const view = ok(await getPaymentById(TOKEN, PAYMENT_ID, NOW));

    expect(view.status).toBe("created");
    expect(paymentData.transitionPaymentStatus).not.toHaveBeenCalled();
  });

  it("returns the provider's view from callback-check without persisting it", async () => {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: `booking:${HOLD_ID}:deposit`,
      description: "Booking deposit",
    });
    fake.markPaymentLinkPaid(link.providerLinkId);
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ providerLinkId: link.providerLinkId }),
    });

    const view = ok(await checkPaymentCallback(TOKEN, PAYMENT_ID, NOW));

    expect(view.status).toBe("captured");
    expect(view.confirmed).toBe(false);
    expect(paymentData.transitionPaymentStatus).not.toHaveBeenCalled();
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });

  it("answers a wrong token exactly like an unknown payment", async () => {
    paymentData.findPaymentById.mockResolvedValue({ status: "ok", data: payment() });

    const result = await getPaymentById("wrong-token", PAYMENT_ID, NOW);

    expect(errorCode(result)).toBe("PAYMENT_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
  });
});

describe("settlePaymentSuccess (webhook only)", () => {
  it("confirms a live held appointment after the verified capture", async () => {
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ status: "pending" }),
    });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("confirmed");
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "captured", providerPaymentId: "pay_1" }),
    );
    expect(bookingData.confirmAppointmentAfterPayment).toHaveBeenCalledWith(HOLD_ID, CUSTOMER_ID);
  });

  it("is idempotent for an already confirmed appointment", async () => {
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured" }),
    });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "confirmed", holdExpiresAt: null }),
    });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("already_settled");
    expect(bookingData.confirmAppointmentAfterPayment).not.toHaveBeenCalled();
  });

  it("ignores a late event the transition guard rejects", async () => {
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ status: "refunded" }),
    });
    paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "invalid" });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("ignored");
    expect(bookingData.confirmAppointmentAfterPayment).not.toHaveBeenCalled();
  });

  it("never confirms a held appointment when the conflicting row is refunded", async () => {
    paymentData.findPaymentById
      .mockResolvedValueOnce({ status: "ok", data: payment({ status: "pending" }) })
      .mockResolvedValue({ status: "ok", data: payment({ status: "refunded" }) });
    paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "conflict" });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("ignored");
    expect(bookingData.confirmAppointmentAfterPayment).not.toHaveBeenCalled();
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });

  it("still confirms a held appointment when the conflicting row is captured", async () => {
    paymentData.findPaymentById
      .mockResolvedValueOnce({ status: "ok", data: payment({ status: "pending" }) })
      .mockResolvedValue({ status: "ok", data: payment({ status: "captured" }) });
    paymentData.transitionPaymentStatus.mockResolvedValue({ status: "ok", data: "conflict" });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("confirmed");
    expect(bookingData.confirmAppointmentAfterPayment).toHaveBeenCalledWith(HOLD_ID, CUSTOMER_ID);
  });

  it("refunds automatically and offers alternatives when the slot was lost", async () => {
    const link = await fake.createPaymentLink({
      amountPaise: 10000,
      purpose: "deposit",
      idempotencyKey: `booking:${HOLD_ID}:deposit`,
      description: "Booking deposit",
    });
    const providerPaymentId = fake.markPaymentLinkPaid(link.providerLinkId);

    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ providerLinkId: link.providerLinkId, providerPaymentId }),
    });
    bookingData.confirmAppointmentAfterPayment.mockResolvedValue({
      status: "ok",
      data: "conflict",
    });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId,
      now: NOW,
    });

    expect(result.outcome).toBe("refunded");
    expect(result.alternatives).toEqual([ALTERNATIVE]);
    expect(result.refundId).toBe(REFUND_ID);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: PAYMENT_ID, idempotencyKey: `refund:${PAYMENT_ID}` }),
    );
  });

  it("does not refund twice when the same event is retried", async () => {
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ status: "pending", providerPaymentId: "pay_1" }),
    });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "expired" }),
    });
    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [
        {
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
        },
      ],
    });

    const result = await settlePaymentSuccess({
      paymentId: PAYMENT_ID,
      providerPaymentId: "pay_1",
      now: NOW,
    });

    expect(result.outcome).toBe("refunded");
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });
});

describe("refundForCancellation", () => {
  /** An appointment 2 h after NOW: exactly on the free-window edge. */
  const STARTS_AT = "2026-12-15T12:00:00.000Z";
  const SECOND_PAYMENT_ID = "d0000000-0000-4000-8000-000000000082";

  function refundRow(overrides: Record<string, unknown> = {}) {
    return {
      id: REFUND_ID,
      paymentId: PAYMENT_ID,
      providerRefundId: "rfnd_1",
      amountPaise: 10000,
      reason: "customer_cancelled",
      status: "processed",
      idempotencyKey: `refund:${PAYMENT_ID}`,
      processedAt: NOW.toISOString(),
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      ...overrides,
    };
  }

  /** A captured payment row whose money exists in the fake provider. */
  async function capturedPayment(amountPaise = 10000, id = PAYMENT_ID): Promise<PaymentRecord> {
    const link = await fake.createPaymentLink({
      amountPaise,
      purpose: "deposit",
      idempotencyKey: `booking:${id}:deposit`,
      description: "Booking deposit",
    });
    const providerPaymentId = fake.markPaymentLinkPaid(link.providerLinkId);

    return payment({
      id,
      status: "captured",
      providerPaymentId,
      providerLinkId: link.providerLinkId,
      amountPaise,
    });
  }

  it("refunds a paid booking inside the free window once", async () => {
    const row = await capturedPayment();

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });

    const result = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: STARTS_AT,
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(result).toMatchObject({
      status: "processed",
      amountPaise: 10000,
      reason: "free_cancel_window",
    });
    expect(result.refundIds).toEqual([REFUND_ID]);
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: PAYMENT_ID,
        amountPaise: 10000,
        status: "pending",
        idempotencyKey: `refund:${PAYMENT_ID}`,
      }),
    );
    expect(paymentData.updateRefundStatus).toHaveBeenCalledWith(
      REFUND_ID,
      expect.objectContaining({ status: "processed", fromStatus: "pending" }),
    );
    expect(paymentData.transitionPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ to: "refunded" }),
    );
  });

  it("is idempotent: a replay finds the processed refund and refunds nothing", async () => {
    const row = await capturedPayment();
    const providerRefund = vi.spyOn(fake, "refund");

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });

    await refundForCancellation({
      appointmentId: HOLD_ID,
      startsAt: STARTS_AT,
      freeCancelHours: 2,
      now: NOW,
    });

    paymentData.listRefundsByPayment.mockResolvedValue({ status: "ok", data: [refundRow()] });

    const replay = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: STARTS_AT,
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(replay.status).toBe("processed");
    expect(providerRefund).toHaveBeenCalledTimes(1);
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
  });

  it("refunds nothing after the free window", async () => {
    const row = await capturedPayment();

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });

    const result = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: "2026-12-15T11:00:00.000Z",
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(result).toMatchObject({
      status: "none",
      amountPaise: 0,
      refundIds: [],
      reason: "outside_cancel_window",
    });
    expect(paymentData.insertRefund).not.toHaveBeenCalled();
  });

  it("keeps a pending refund after a provider failure and completes it on retry", async () => {
    const row = await capturedPayment();

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });
    providerSelection.selectPaymentProvider.mockReturnValue({
      ...fake,
      refund: vi
        .fn()
        .mockRejectedValue(new PaymentProviderError("network_error", "down", { retryable: true })),
    });

    const first = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: STARTS_AT,
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    // The window is closed now, but the money was promised: the intent stays.
    expect(first.status).toBe("pending");
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending", idempotencyKey: `refund:${PAYMENT_ID}` }),
    );

    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [refundRow({ status: "pending", providerRefundId: null, processedAt: null })],
    });
    providerSelection.selectPaymentProvider.mockReturnValue(fake);

    const retry = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: "2026-12-15T11:00:00.000Z",
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(retry.status).toBe("processed");
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(1);
    expect(paymentData.updateRefundStatus).toHaveBeenCalledTimes(1);
  });

  it("accumulates partial refunds: only the remainder is refunded", async () => {
    const row = await capturedPayment();

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });
    paymentData.listRefundsByPayment.mockResolvedValue({
      status: "ok",
      data: [refundRow({ amountPaise: 4000 })],
    });

    const result = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: STARTS_AT,
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(result.amountPaise).toBe(6000);
    expect(paymentData.insertRefund).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 6000, idempotencyKey: `refund:${PAYMENT_ID}:r2` }),
    );
  });

  it("refunds a second payment of the same appointment too", async () => {
    const first = await capturedPayment(10000);
    const second = await capturedPayment(5000, SECOND_PAYMENT_ID);

    paymentData.listPaymentsByAppointment.mockResolvedValue({
      status: "ok",
      data: [first, second],
    });

    const result = ok(
      await refundForCancellation({
        appointmentId: HOLD_ID,
        startsAt: STARTS_AT,
        freeCancelHours: 2,
        now: NOW,
      }),
    );

    expect(result.amountPaise).toBe(15000);
    expect(paymentData.insertRefund).toHaveBeenCalledTimes(2);
  });

  it("names the failing payment in the error so the caller can audit it", async () => {
    const row = await capturedPayment();

    paymentData.listPaymentsByAppointment.mockResolvedValue({ status: "ok", data: [row] });
    // The pending intent could not be stored.
    paymentData.insertRefund.mockResolvedValue({ status: "error" });

    const result = await refundForCancellation({
      appointmentId: HOLD_ID,
      startsAt: STARTS_AT,
      freeCancelHours: 2,
      now: NOW,
    });

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : null).toBe("PAYMENT_UNAVAILABLE");
    expect(result.status === "error" ? result.error.details : null).toEqual({
      appointmentId: HOLD_ID,
      paymentId: PAYMENT_ID,
    });
  });
});

describe("getPaymentReceipt", () => {
  function receiptRefund(overrides: Record<string, unknown> = {}) {
    return {
      id: "d0000000-0000-4000-8000-000000000091",
      paymentId: PAYMENT_ID,
      providerRefundId: "rfnd_1",
      amountPaise: 5000,
      reason: "customer_cancelled",
      status: "processed",
      idempotencyKey: `refund:${PAYMENT_ID}`,
      processedAt: NOW.toISOString(),
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      ...overrides,
    };
  }

  beforeEach(() => {
    paymentData.findPaymentById.mockResolvedValue({
      status: "ok",
      data: payment({ status: "captured", amountPaise: 10000 }),
    });
    bookingData.listAppointmentServices.mockResolvedValue({
      status: "ok",
      data: [
        {
          serviceId: "d0000000-0000-4000-8000-000000000021",
          serviceName: "Haircut",
          pricePaise: 20000,
          durationMinutes: 30,
          quantity: 1,
        },
      ],
    });
    paymentData.listPaymentsByAppointment.mockResolvedValue({
      status: "ok",
      data: [payment({ status: "captured", amountPaise: 10000 })],
    });
  });

  it("builds a GST-free receipt with deposit, balance and refund totals", async () => {
    paymentData.listPaymentsByAppointment.mockResolvedValue({
      status: "ok",
      data: [
        payment({ status: "captured", amountPaise: 10000, purpose: "deposit" }),
        payment({
          id: "d0000000-0000-4000-8000-000000000082",
          status: "captured",
          amountPaise: 10000,
          purpose: "balance",
        }),
      ],
    });
    paymentData.listRefundsByPayment.mockImplementation((id: string) =>
      Promise.resolve({
        status: "ok",
        data: id === PAYMENT_ID ? [receiptRefund()] : [],
      }),
    );

    const receipt = ok(await getPaymentReceipt(TOKEN, PAYMENT_ID, NOW));

    expect(receipt.gstInvoice).toBe(false);
    expect(receipt.note).toMatch(/not a GST invoice/i);
    expect(receipt.shop).toEqual({
      name: "HoneyGlow",
      address: "CNR School opposite, Walajapet, Ranipet",
      phone: "+91 95383 29732",
    });
    expect(receipt.totals).toMatchObject({
      chargesPaise: 20000,
      totalPaise: 20000,
      paidPaise: 20000,
      refundedPaise: 5000,
      netPaidPaise: 15000,
      balanceDuePaise: 5000,
    });
    expect(receipt.payments).toHaveLength(2);
    expect(receipt.refunds).toHaveLength(1);
  });

  it("answers a wrong token exactly like an unknown payment", async () => {
    const result = await getPaymentReceipt("wrong-token", PAYMENT_ID, NOW);

    expect(errorCode(result)).toBe("PAYMENT_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
  });

  it("accepts the owning customer's session", async () => {
    session.requireSession.mockResolvedValue({
      status: "ok",
      data: { customer: CUSTOMER, token: { sub: CUSTOMER_ID } },
    });

    const receipt = ok(await getPaymentReceipt("session-token", PAYMENT_ID, NOW));

    expect(receipt.receiptNumber).toMatch(/^RCPT-/);
  });

  it("answers another customer's session like an unknown payment", async () => {
    session.requireSession.mockResolvedValue({
      status: "ok",
      data: {
        customer: {
          id: "d0000000-0000-4000-8000-000000000012",
          fullName: "Other",
          mobile: "+919800000000",
        },
        token: { sub: "d0000000-0000-4000-8000-000000000012" },
      },
    });

    const result = await getPaymentReceipt("session-token", PAYMENT_ID, NOW);

    expect(errorCode(result)).toBe("PAYMENT_NOT_FOUND");
  });
});
