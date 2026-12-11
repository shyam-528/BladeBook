import { beforeEach, describe, expect, it, vi } from "vitest";

const bookings = vi.hoisted(() => ({ cancelBooking: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkManageAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/bookings", () => bookings);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const BOOKING_ID = "d0000000-0000-4000-8000-000000000071";
const CANCELLED = {
  id: BOOKING_ID,
  status: "cancelled",
  startsAt: "2026-12-14T04:30:00.000Z",
  late: false,
  freeCancellationUntil: "2026-12-14T02:30:00.000Z",
};

function post(
  body?: unknown,
  headers: Record<string, string> = { authorization: "Bearer secret-token" },
): Request {
  return new Request(`http://localhost/api/v1/bookings/${BOOKING_ID}/cancel`, {
    method: "POST",
    headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

function context(id = BOOKING_ID) {
  return { params: Promise.resolve({ id }) };
}

type Body = { data?: unknown; error?: { code: string } };

beforeEach(() => {
  vi.clearAllMocks();
  bookings.cancelBooking.mockResolvedValue({ status: "ok", data: CANCELLED });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkManageAttemptLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/bookings/[id]/cancel", () => {
  it("cancels with an empty body and a bearer token", async () => {
    const response = await POST(post(), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(CANCELLED);
    expect(bookings.cancelBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token", {});
  });

  it("passes an optional reason through", async () => {
    await POST(post({ reason: "feeling unwell" }, { "x-manage-token": "secret-token" }), context());

    expect(bookings.cancelBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token", {
      reason: "feeling unwell",
    });
  });

  it("requires a manage token", async () => {
    const response = await POST(post(undefined, {}), context());

    expect(response.status).toBe(401);
    expect(bookings.cancelBooking).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and an over-long reason", async () => {
    const badJson = await POST(post("{not json"), context());
    const longReason = await POST(post({ reason: "x".repeat(501) }), context());

    expect(badJson.status).toBe(400);
    expect(longReason.status).toBe(400);
    expect(bookings.cancelBooking).not.toHaveBeenCalled();
  });

  it("answers 429 when the IP used its hourly manage attempts", async () => {
    rateLimit.checkManageAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many booking changes.", status: 429 },
    });

    const response = await POST(post(), context());

    expect(response.status).toBe(429);
    expect(bookings.cancelBooking).not.toHaveBeenCalled();
  });

  it("maps a closed window to 409", async () => {
    bookings.cancelBooking.mockResolvedValue({
      status: "error",
      error: {
        code: "CANCEL_WINDOW_CLOSED",
        message: "This booking can no longer be cancelled online.",
        status: 409,
      },
    });

    const response = await POST(post(), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("CANCEL_WINDOW_CLOSED");
  });
});
