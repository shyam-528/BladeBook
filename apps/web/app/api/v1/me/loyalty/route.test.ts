import { beforeEach, describe, expect, it, vi } from "vitest";

const loyalty = vi.hoisted(() => ({ getMyLoyalty: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/loyalty", () => loyalty);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET } from "./route";

const CARD = {
  customer: { fullName: "Asha Rao", mobile: "+919876543210" },
  timeZone: "Asia/Kolkata",
  balance: 3,
  stamps: 3,
  stampsRequired: 10,
  lifetimeVisits: 3,
  rewardsEarned: 0,
  recent: [],
  referral: { invited: 0, rewarded: 0, joinedByReferral: false },
};

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/me/loyalty", { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
  loyalty.getMyLoyalty.mockResolvedValue({ status: "ok", data: CARD });
});

describe("GET /api/v1/me/loyalty", () => {
  it("returns the signed-in customer's card", async () => {
    const response = await GET(request({ authorization: "Bearer v1.payload.signature" }));
    const body = (await response.json()) as { data?: unknown };

    expect(response.status).toBe(200);
    expect(body.data).toEqual(CARD);
    expect(loyalty.getMyLoyalty).toHaveBeenCalledWith("v1.payload.signature");
  });

  it("answers 401 without a bearer token", async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(loyalty.getMyLoyalty).not.toHaveBeenCalled();
    expect(rateLimit.checkMeRequestLimit).not.toHaveBeenCalled();
  });

  it("maps a rate limit to 429 before the service", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await GET(request({ authorization: "Bearer token" }))).status).toBe(429);
    expect(loyalty.getMyLoyalty).not.toHaveBeenCalled();
  });

  it("maps an invalid session to 401", async () => {
    loyalty.getMyLoyalty.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const response = await GET(request({ authorization: "Bearer expired" }));

    expect(response.status).toBe(401);
  });
});
