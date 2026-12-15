import { beforeEach, describe, expect, it, vi } from "vitest";

const payments = vi.hoisted(() => ({ initiatePaymentForAppointment: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkBookingAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/payments", () => payments);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";

const SUMMARY = {
  paymentId: "d0000000-0000-4000-8000-000000000081",
  appointmentId: APPOINTMENT_ID,
  status: "created",
  amountPaise: 10000,
  purpose: "deposit",
  providerLinkUrl: "https://fake-payments.invalid/pay/fake_plink_1",
  providerOrderId: null,
  expiresAt: "2026-12-15T10:05:00.000Z",
  created: true,
};

function post(body: unknown, token: string | null = "manage-token"): Request {
  return new Request("http://localhost/api/v1/payments", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { "x-manage-token": token }),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  payments.initiatePaymentForAppointment.mockResolvedValue({ status: "ok", data: SUMMARY });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkBookingAttemptLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/payments", () => {
  it("requires a token", async () => {
    const response = await POST(post({ appointmentId: APPOINTMENT_ID }, null));

    expect(response.status).toBe(401);
    expect(payments.initiatePaymentForAppointment).not.toHaveBeenCalled();
  });

  it("returns 201 for a new payment and 200 for a replay", async () => {
    const created = await POST(post({ appointmentId: APPOINTMENT_ID }));

    expect(created.status).toBe(201);
    expect(payments.initiatePaymentForAppointment).toHaveBeenCalledWith("manage-token", {
      appointmentId: APPOINTMENT_ID,
    });

    payments.initiatePaymentForAppointment.mockResolvedValue({
      status: "ok",
      data: { ...SUMMARY, created: false },
    });

    expect((await POST(post({ appointmentId: APPOINTMENT_ID }))).status).toBe(200);
  });

  it("drops client-supplied amount, purpose and status", async () => {
    await POST(
      post({
        appointmentId: APPOINTMENT_ID,
        amountPaise: 1,
        purpose: "full",
        status: "captured",
      }),
    );

    const arg = payments.initiatePaymentForAppointment.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;

    expect(arg).toEqual({ appointmentId: APPOINTMENT_ID });
  });

  it("rejects a body without a uuid appointmentId", async () => {
    expect((await POST(post({ appointmentId: "not-a-uuid" }))).status).toBe(400);
    expect((await POST(post({}))).status).toBe(400);
    expect(payments.initiatePaymentForAppointment).not.toHaveBeenCalled();
  });

  it("answers 429 before starting a payment", async () => {
    rateLimit.checkBookingAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many attempts.", status: 429 },
    });

    expect((await POST(post({ appointmentId: APPOINTMENT_ID }))).status).toBe(429);
    expect(payments.initiatePaymentForAppointment).not.toHaveBeenCalled();
  });

  it("maps a service error to its status", async () => {
    payments.initiatePaymentForAppointment.mockResolvedValue({
      status: "error",
      error: { code: "PAYMENT_NOT_REQUIRED", message: "No payment due.", status: 409 },
    });

    expect((await POST(post({ appointmentId: APPOINTMENT_ID }))).status).toBe(409);
  });
});
