import { beforeEach, describe, expect, it, vi } from "vitest";

const payments = vi.hoisted(() => ({ checkPaymentCallback: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/payments", () => payments);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";

const VIEW = {
  paymentId: PAYMENT_ID,
  status: "captured",
  providerStatus: "paid",
  amountPaise: 10000,
  amountRefundedPaise: 0,
  confirmed: false,
};

function post(token: string | null = "manage-token"): Request {
  return new Request(`http://localhost/api/v1/payments/${PAYMENT_ID}/callback-check`, {
    method: "POST",
    headers: token === null ? {} : { "x-manage-token": token },
  });
}

const context = { params: Promise.resolve({ id: PAYMENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  payments.checkPaymentCallback.mockResolvedValue({ status: "ok", data: VIEW });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/payments/[id]/callback-check", () => {
  it("returns the provider view, always unconfirmed", async () => {
    const response = await POST(post(), context);
    const body = (await response.json()) as { data: typeof VIEW };

    expect(response.status).toBe(200);
    expect(payments.checkPaymentCallback).toHaveBeenCalledWith("manage-token", PAYMENT_ID);
    expect(body.data.confirmed).toBe(false);
  });

  it("requires a token", async () => {
    expect((await POST(post(null), context)).status).toBe(401);
    expect(payments.checkPaymentCallback).not.toHaveBeenCalled();
  });

  it("maps a provider failure to its status", async () => {
    payments.checkPaymentCallback.mockResolvedValue({
      status: "error",
      error: { code: "PAYMENT_UNAVAILABLE", message: "Try again.", status: 503 },
    });

    expect((await POST(post(), context)).status).toBe(503);
  });

  it("answers 429 when the IP is over its read budget", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await POST(post(), context)).status).toBe(429);
    expect(payments.checkPaymentCallback).not.toHaveBeenCalled();
  });
});
