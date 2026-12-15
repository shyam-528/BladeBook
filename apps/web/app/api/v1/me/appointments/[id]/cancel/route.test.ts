import { beforeEach, describe, expect, it, vi } from "vitest";

const bookings = vi.hoisted(() => ({ cancelMyAppointment: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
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
  headers: Record<string, string> = { authorization: "Bearer session-token" },
): Request {
  return new Request(`http://localhost/api/v1/me/appointments/${BOOKING_ID}/cancel`, {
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
  bookings.cancelMyAppointment.mockResolvedValue({ status: "ok", data: CANCELLED });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/me/appointments/[id]/cancel", () => {
  it("cancels with an empty body and a session token", async () => {
    const response = await POST(post(), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(CANCELLED);
    expect(bookings.cancelMyAppointment).toHaveBeenCalledWith("session-token", BOOKING_ID, {});
  });

  it("passes an optional reason through", async () => {
    await POST(post({ reason: "feeling unwell" }), context());

    expect(bookings.cancelMyAppointment).toHaveBeenCalledWith("session-token", BOOKING_ID, {
      reason: "feeling unwell",
    });
  });

  it("requires a session bearer token", async () => {
    const response = await POST(post(undefined, {}), context());

    expect(response.status).toBe(401);
    expect(bookings.cancelMyAppointment).not.toHaveBeenCalled();
  });

  it("does not accept a manage token as a session", async () => {
    const response = await POST(post(undefined, { "x-manage-token": "manage-token" }), context());

    expect(response.status).toBe(401);
    expect(bookings.cancelMyAppointment).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and an over-long reason", async () => {
    const badJson = await POST(post("{not json"), context());
    const longReason = await POST(post({ reason: "x".repeat(501) }), context());

    expect(badJson.status).toBe(400);
    expect(longReason.status).toBe(400);
    expect(bookings.cancelMyAppointment).not.toHaveBeenCalled();
  });

  it("answers 429 when the IP used its hourly requests", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    const response = await POST(post(), context());

    expect(response.status).toBe(429);
    expect(bookings.cancelMyAppointment).not.toHaveBeenCalled();
  });

  it("maps an expired session to 401", async () => {
    bookings.cancelMyAppointment.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const response = await POST(post(), context());

    expect(response.status).toBe(401);
  });

  it("maps another customer's booking to the same 404 as an unknown id", async () => {
    bookings.cancelMyAppointment.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_NOT_FOUND", message: "This booking link is invalid.", status: 404 },
    });

    const response = await POST(post(), context());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(404);
    expect(body.error?.code).toBe("BOOKING_NOT_FOUND");
  });

  it("maps a closed window to 409", async () => {
    bookings.cancelMyAppointment.mockResolvedValue({
      status: "error",
      error: {
        code: "CANCEL_WINDOW_CLOSED",
        message: "This booking can no longer be cancelled online.",
        status: 409,
      },
    });

    const response = await POST(post(), context());

    expect(response.status).toBe(409);
  });

  it("returns the late flag for a cancellation after the free window", async () => {
    bookings.cancelMyAppointment.mockResolvedValue({
      status: "ok",
      data: { ...CANCELLED, late: true },
    });

    const response = await POST(post(), context());
    const body = (await response.json()) as Body;

    expect((body.data as { late: boolean }).late).toBe(true);
  });
});
