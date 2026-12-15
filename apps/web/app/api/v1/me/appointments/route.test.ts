import { beforeEach, describe, expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({ getMyAppointments: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/me", () => me);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET } from "./route";

const RESPONSE = {
  customer: { fullName: "Asha Rao", mobile: "+919876543210" },
  timeZone: "Asia/Kolkata",
  generatedAt: "2026-12-15T10:00:00.000Z",
  upcoming: [
    {
      id: "d0000000-0000-4000-8000-000000000010",
      status: "confirmed",
      startsAt: "2026-12-16T05:00:00.000Z",
      blockedUntil: "2026-12-16T05:45:00.000Z",
      durationMinutes: 30,
      pricePaise: 20000,
      staffId: "d0000000-0000-4000-8000-000000000003",
      staffName: "Bilal",
      services: [],
      createdAt: "2026-12-10T09:00:00.000Z",
      cancelledAt: null,
    },
  ],
  history: [],
};

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/me/appointments", { headers });
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

type Body = {
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
};

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
  me.getMyAppointments.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("GET /api/v1/me/appointments", () => {
  it("returns the signed-in customer's appointments", async () => {
    const response = await GET(request(bearer("v1.payload.signature")));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(me.getMyAppointments).toHaveBeenCalledWith("v1.payload.signature");
  });

  it("answers 401 without a bearer token", async () => {
    const response = await GET(request());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(401);
    expect(body.error?.code).toBe("UNAUTHORIZED");
    expect(me.getMyAppointments).not.toHaveBeenCalled();
    expect(rateLimit.checkMeRequestLimit).not.toHaveBeenCalled();
  });

  it("does not accept a manage token as a session", async () => {
    const response = await GET(request({ "x-manage-token": "manage-token" }));

    expect(response.status).toBe(401);
    expect(me.getMyAppointments).not.toHaveBeenCalled();
  });

  it("rejects an empty bearer value", async () => {
    expect((await GET(request({ authorization: "Bearer   " }))).status).toBe(401);
  });

  it("maps a rate limit to 429 before the service", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    const response = await GET(request(bearer("token")));

    expect(response.status).toBe(429);
    expect(me.getMyAppointments).not.toHaveBeenCalled();
  });

  it("maps an invalid session to 401 and keeps the error shape", async () => {
    me.getMyAppointments.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const response = await GET(request(bearer("expired")));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(401);
    expect(body.error).toEqual({
      code: "SESSION_INVALID",
      message: "Please sign in again.",
    });
  });

  it("never adds a manage token to the response", async () => {
    const response = await GET(request(bearer("token")));
    const text = await response.text();

    expect(text).not.toContain("manageToken");
    expect(text).not.toContain("manage_token");
  });
});
