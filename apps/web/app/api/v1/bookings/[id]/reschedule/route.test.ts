import { beforeEach, describe, expect, it, vi } from "vitest";

const bookings = vi.hoisted(() => ({ rescheduleBooking: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkManageAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/bookings", () => bookings);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const BOOKING_ID = "d0000000-0000-4000-8000-000000000071";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const STARTS_AT = "2026-12-14T05:00:00.000Z";
const MOVED = { id: BOOKING_ID, status: "confirmed", startsAt: STARTS_AT };

function post(
  body: unknown,
  headers: Record<string, string> = { authorization: "Bearer secret-token" },
): Request {
  return new Request(`http://localhost/api/v1/bookings/${BOOKING_ID}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function context(id = BOOKING_ID) {
  return { params: Promise.resolve({ id }) };
}

type Body = { data?: unknown; error?: { code: string; details?: unknown } };

beforeEach(() => {
  vi.clearAllMocks();
  bookings.rescheduleBooking.mockResolvedValue({ status: "ok", data: MOVED });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkManageAttemptLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/bookings/[id]/reschedule", () => {
  it("moves the booking for a bearer token", async () => {
    const response = await POST(post({ startsAt: STARTS_AT }), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(MOVED);
    expect(bookings.rescheduleBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token", {
      startsAt: STARTS_AT,
    });
  });

  it("accepts X-Manage-Token and an optional staffId", async () => {
    await POST(
      post({ startsAt: STARTS_AT, staffId: STAFF_ID }, { "x-manage-token": "secret-token" }),
      context(),
    );

    expect(bookings.rescheduleBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token", {
      startsAt: STARTS_AT,
      staffId: STAFF_ID,
    });
  });

  it("drops client-supplied price and duration", async () => {
    await POST(post({ startsAt: STARTS_AT, pricePaise: 1, durationMinutes: 1 }), context());

    const arg = bookings.rescheduleBooking.mock.calls[0]?.[2] as Record<string, unknown>;

    expect(arg).toEqual({ startsAt: STARTS_AT });
  });

  it("requires a manage token", async () => {
    const response = await POST(post({ startsAt: STARTS_AT }, {}), context());

    expect(response.status).toBe(401);
    expect(bookings.rescheduleBooking).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and a missing startsAt", async () => {
    const badJson = await POST(post("{not json"), context());
    const missing = await POST(post({}), context());

    expect(badJson.status).toBe(400);
    expect(missing.status).toBe(400);
    expect(bookings.rescheduleBooking).not.toHaveBeenCalled();
  });

  it("answers 429 when the IP used its hourly manage attempts", async () => {
    rateLimit.checkManageAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many booking changes.", status: 429 },
    });

    const response = await POST(post({ startsAt: STARTS_AT }), context());

    expect(response.status).toBe(429);
    expect(bookings.rescheduleBooking).not.toHaveBeenCalled();
  });

  it("maps a closed window to 409", async () => {
    bookings.rescheduleBooking.mockResolvedValue({
      status: "error",
      error: {
        code: "RESCHEDULE_WINDOW_CLOSED",
        message: "This booking can no longer be rescheduled online.",
        status: 409,
        details: { freeUntil: "2026-12-14T02:30:00.000Z" },
      },
    });

    const response = await POST(post({ startsAt: STARTS_AT }), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("RESCHEDULE_WINDOW_CLOSED");
  });

  it("maps a taken slot to 409 with alternatives", async () => {
    const alternatives = [{ startsAt: "2026-12-14T06:00:00.000Z", staffId: STAFF_ID }];
    bookings.rescheduleBooking.mockResolvedValue({
      status: "error",
      error: {
        code: "SLOT_TAKEN",
        message: "That time was just taken.",
        status: 409,
        details: { alternatives },
      },
    });

    const response = await POST(post({ startsAt: STARTS_AT }), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.details).toEqual({ alternatives });
  });
});
