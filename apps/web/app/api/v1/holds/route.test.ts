import { beforeEach, describe, expect, it, vi } from "vitest";

const holds = vi.hoisted(() => ({ createHold: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkBookingAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/holds", () => holds);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const STARTS_AT = "2026-12-14T04:30:00.000Z";

const HOLD = {
  id: "d0000000-0000-4000-8000-000000000071",
  staffId: "d0000000-0000-4000-8000-000000000003",
  startsAt: STARTS_AT,
  blockedUntil: "2026-12-14T05:05:00.000Z",
  expiresAt: "2026-12-14T00:05:00.000Z",
  pricePaise: 20000,
  durationMinutes: 30,
  manageToken: "token",
};

function post(body: unknown): Request {
  return new Request("http://localhost/api/v1/holds", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

type Body = { data?: unknown; error?: { code: string; details?: unknown } };

beforeEach(() => {
  vi.clearAllMocks();
  holds.createHold.mockResolvedValue({ status: "ok", data: HOLD });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkBookingAttemptLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/holds", () => {
  it("returns 201 with the hold and defaults to any barber", async () => {
    const response = await POST(post({ serviceId: "haircut", startsAt: STARTS_AT }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(201);
    expect(body.data).toEqual(HOLD);
    expect(holds.createHold).toHaveBeenCalledWith({
      serviceId: "haircut",
      startsAt: STARTS_AT,
      anyBarber: true,
    });
  });

  it("drops client-supplied price and duration before the service call", async () => {
    await POST(
      post({
        serviceId: "haircut",
        startsAt: STARTS_AT,
        staffId: "d0000000-0000-4000-8000-000000000003",
        pricePaise: 1,
        durationMinutes: 1,
      }),
    );

    const arg = holds.createHold.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(arg).toEqual({
      serviceId: "haircut",
      startsAt: STARTS_AT,
      staffId: "d0000000-0000-4000-8000-000000000003",
    });
    expect(arg).not.toHaveProperty("pricePaise");
    expect(arg).not.toHaveProperty("durationMinutes");
  });

  it("rejects invalid JSON", async () => {
    const request = new Request("http://localhost/api/v1/holds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(holds.createHold).not.toHaveBeenCalled();
  });

  it("rejects a missing startsAt", async () => {
    const response = await POST(post({ serviceId: "haircut" }));

    expect(response.status).toBe(400);
    expect(holds.createHold).not.toHaveBeenCalled();
  });

  it("rejects staffId together with anyBarber", async () => {
    const response = await POST(
      post({
        serviceId: "haircut",
        startsAt: STARTS_AT,
        staffId: "d0000000-0000-4000-8000-000000000003",
        anyBarber: true,
      }),
    );

    expect(response.status).toBe(400);
    expect(holds.createHold).not.toHaveBeenCalled();
  });

  it("answers 429 when the IP used its hourly booking attempts", async () => {
    rateLimit.checkBookingAttemptLimit.mockResolvedValue({
      status: "error",
      error: {
        code: "RATE_LIMITED",
        message: "Too many booking attempts.",
        status: 429,
        details: { retryAfterSeconds: 45 },
      },
    });

    const response = await POST(post({ serviceId: "haircut", startsAt: STARTS_AT }));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("45");
    expect((await response.json()).error.details).toEqual({ retryAfterSeconds: 45 });
    expect(holds.createHold).not.toHaveBeenCalled();
  });

  it("maps a taken slot to 409 with alternatives", async () => {
    const alternatives = [{ startsAt: "2026-12-14T04:45:00.000Z", staffId: "barber" }];
    holds.createHold.mockResolvedValue({
      status: "error",
      error: {
        code: "SLOT_TAKEN",
        message: "That time was just taken.",
        status: 409,
        details: { alternatives },
      },
    });

    const response = await POST(post({ serviceId: "haircut", startsAt: STARTS_AT }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("SLOT_TAKEN");
    expect(body.error?.details).toEqual({ alternatives });
  });
});
