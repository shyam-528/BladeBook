import { beforeEach, describe, expect, it, vi } from "vitest";

const payments = vi.hoisted(() => ({ getPaymentById: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/payments", () => payments);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET } from "./route";

const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";

const VIEW = {
  paymentId: PAYMENT_ID,
  appointmentId: "d0000000-0000-4000-8000-000000000071",
  status: "created",
  amountPaise: 10000,
  purpose: "deposit",
  providerLinkUrl: "https://fake-payments.invalid/pay/fake_plink_1",
  providerOrderId: null,
  expiresAt: "2026-12-15T10:05:00.000Z",
  providerStatus: "created",
  providerPaymentId: null,
  capturedAt: null,
};

function get(token: string | null = "manage-token"): Request {
  return new Request(`http://localhost/api/v1/payments/${PAYMENT_ID}`, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  });
}

const context = { params: Promise.resolve({ id: PAYMENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  payments.getPaymentById.mockResolvedValue({ status: "ok", data: VIEW });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("GET /api/v1/payments/[id]", () => {
  it("returns the stored payment status", async () => {
    const response = await GET(get(), context);

    expect(response.status).toBe(200);
    expect(payments.getPaymentById).toHaveBeenCalledWith("manage-token", PAYMENT_ID);

    const body = (await response.json()) as { data: typeof VIEW };

    expect(body.data.status).toBe("created");
    expect(body.data).not.toHaveProperty("confirmed");
  });

  it("requires a token", async () => {
    expect((await GET(get(null), context)).status).toBe(401);
    expect(payments.getPaymentById).not.toHaveBeenCalled();
  });

  it("maps an unknown payment to 404", async () => {
    payments.getPaymentById.mockResolvedValue({
      status: "error",
      error: { code: "PAYMENT_NOT_FOUND", message: "Unknown.", status: 404 },
    });

    expect((await GET(get("wrong-token"), context)).status).toBe(404);
  });

  it("answers 429 when the IP is over its read budget", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await GET(get(), context)).status).toBe(429);
    expect(payments.getPaymentById).not.toHaveBeenCalled();
  });
});
