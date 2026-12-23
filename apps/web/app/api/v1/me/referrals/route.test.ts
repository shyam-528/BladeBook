import { beforeEach, describe, expect, it, vi } from "vitest";

const loyalty = vi.hoisted(() => ({ submitReferral: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/loyalty", () => loyalty);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/me/referrals", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const BEARER = { authorization: "Bearer v1.payload.signature" };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
  loyalty.submitReferral.mockResolvedValue({ status: "ok", data: { submitted: true } });
});

describe("POST /api/v1/me/referrals", () => {
  it("submits the friend's number for the signed-in customer", async () => {
    const response = await POST(request({ friendMobile: "9123456780" }, BEARER));
    const body = (await response.json()) as { data?: unknown };

    expect(response.status).toBe(201);
    expect(body.data).toEqual({ submitted: true });
    expect(loyalty.submitReferral).toHaveBeenCalledWith("v1.payload.signature", {
      friendMobile: "+919123456780",
    });
  });

  it("rejects an invalid number before the service", async () => {
    const response = await POST(request({ friendMobile: "123" }, BEARER));

    expect(response.status).toBe(400);
    expect(loyalty.submitReferral).not.toHaveBeenCalled();
  });

  it("answers 401 without a session token", async () => {
    const response = await POST(request({ friendMobile: "9123456780" }));

    expect(response.status).toBe(401);
    expect(loyalty.submitReferral).not.toHaveBeenCalled();
  });

  it("maps a self-referral to its own code", async () => {
    loyalty.submitReferral.mockResolvedValue({
      status: "error",
      error: { code: "SELF_REFERRAL", message: "You can't refer your own number.", status: 400 },
    });

    const response = await POST(request({ friendMobile: "9876543210" }, BEARER));
    const body = (await response.json()) as { error?: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("SELF_REFERRAL");
  });
});
