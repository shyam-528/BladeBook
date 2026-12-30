// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const bookings = vi.hoisted(() => ({ confirmBooking: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkBookingAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/bookings", () => bookings);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const HOLD_ID = "d0000000-0000-4000-8000-000000000071";

const VALID = {
  holdId: HOLD_ID,
  manageToken: "token",
  mobile: "9876543210",
  consent: { bookingMessages: true },
};

const BOOKING = { id: HOLD_ID, status: "confirmed", manageToken: "token" };

function post(body: unknown): Request {
  return new Request("http://localhost/api/v1/bookings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  bookings.confirmBooking.mockResolvedValue({ status: "ok", data: BOOKING });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkBookingAttemptLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("POST /api/v1/bookings", () => {
  it("returns 201 with the confirmed booking", async () => {
    const response = await POST(post(VALID));

    expect(response.status).toBe(201);
    expect(bookings.confirmBooking).toHaveBeenCalledWith(
      expect.objectContaining({ holdId: HOLD_ID, mobile: "+919876543210" }),
    );
  });

  it("never silently books as a guest when the login cookie is missing", async () => {
    const request = post(VALID);
    request.headers.set("x-honeyglow-customer", "customer_a");
    expect((await POST(request)).status).toBe(401);
    expect(bookings.confirmBooking).not.toHaveBeenCalled();
  });

  it("drops client-supplied price and status", async () => {
    await POST(post({ ...VALID, pricePaise: 1, status: "confirmed", account: { id: HOLD_ID } }));

    const arg = bookings.confirmBooking.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(arg).not.toHaveProperty("pricePaise");
    expect(arg).not.toHaveProperty("status");
    expect(arg).not.toHaveProperty("account");
  });

  it("requires consent and a valid mobile number", async () => {
    expect((await POST(post({ ...VALID, consent: undefined }))).status).toBe(400);
    expect((await POST(post({ ...VALID, mobile: "12ab" }))).status).toBe(400);
    expect(bookings.confirmBooking).not.toHaveBeenCalled();
  });

  it("answers 429 before confirming when the IP is over its limit", async () => {
    rateLimit.checkBookingAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many booking attempts.", status: 429 },
    });

    const response = await POST(post(VALID));

    expect(response.status).toBe(429);
    expect(bookings.confirmBooking).not.toHaveBeenCalled();
  });

  it("maps an expired hold to 409", async () => {
    bookings.confirmBooking.mockResolvedValue({
      status: "error",
      error: { code: "HOLD_EXPIRED", message: "That hold has expired.", status: 409 },
    });

    const response = await POST(post(VALID));

    expect(response.status).toBe(409);
  });
});
