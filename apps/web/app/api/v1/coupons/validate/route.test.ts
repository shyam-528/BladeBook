import { beforeEach, describe, expect, it, vi } from "vitest";

const coupons = vi.hoisted(() => ({ validateCouponForHold: vi.fn() }));

vi.mock("@/lib/server/coupons", () => coupons);

import { POST } from "./route";

const HOLD_ID = "f0000000-0000-4000-8000-000000000001";
const QUOTE = { code: "SAVE10", discountPaise: 2000, totalPaise: 18000 };

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/coupons/validate", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const BEARER = { authorization: "Bearer manage-token" };

beforeEach(() => {
  vi.clearAllMocks();
  coupons.validateCouponForHold.mockResolvedValue({ status: "ok", data: QUOTE });
});

describe("POST /api/v1/coupons/validate", () => {
  it("quotes the coupon for the hold", async () => {
    const response = await POST(request({ holdId: HOLD_ID, code: "save10" }, BEARER));
    const body = (await response.json()) as { data?: unknown };

    expect(response.status).toBe(200);
    expect(body.data).toEqual(QUOTE);
    expect(coupons.validateCouponForHold).toHaveBeenCalledWith({
      holdId: HOLD_ID,
      manageToken: "manage-token",
      code: "save10",
    });
  });

  it("requires a manage token", async () => {
    const response = await POST(request({ holdId: HOLD_ID, code: "SAVE10" }));

    expect(response.status).toBe(401);
    expect(coupons.validateCouponForHold).not.toHaveBeenCalled();
  });

  it("rejects a malformed body before the service", async () => {
    const response = await POST(request({ holdId: "not-a-uuid", code: "" }, BEARER));

    expect(response.status).toBe(400);
    expect(coupons.validateCouponForHold).not.toHaveBeenCalled();
  });

  it("maps an invalid coupon to its code and status", async () => {
    coupons.validateCouponForHold.mockResolvedValue({
      status: "error",
      error: { code: "COUPON_EXPIRED", message: "That code has expired.", status: 409 },
    });

    const response = await POST(request({ holdId: HOLD_ID, code: "OLD" }, BEARER));
    const body = (await response.json()) as { error?: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("COUPON_EXPIRED");
  });
});
