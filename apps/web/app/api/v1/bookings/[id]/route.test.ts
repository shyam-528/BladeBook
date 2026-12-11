import { beforeEach, describe, expect, it, vi } from "vitest";

const bookings = vi.hoisted(() => ({ getBooking: vi.fn() }));

vi.mock("@/lib/server/bookings", () => bookings);

import { GET } from "./route";

const BOOKING_ID = "d0000000-0000-4000-8000-000000000071";
const BOOKING = { id: BOOKING_ID, status: "confirmed" };

function get(headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost/api/v1/bookings/${BOOKING_ID}`, { headers });
}

function context(id = BOOKING_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  bookings.getBooking.mockResolvedValue({ status: "ok", data: BOOKING });
});

describe("GET /api/v1/bookings/[id]", () => {
  it("returns the booking for a bearer token", async () => {
    const response = await GET(get({ authorization: "Bearer secret-token" }), context());

    expect(response.status).toBe(200);
    expect(bookings.getBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token");
  });

  it("accepts X-Manage-Token as well", async () => {
    await GET(get({ "x-manage-token": "secret-token" }), context());

    expect(bookings.getBooking).toHaveBeenCalledWith(BOOKING_ID, "secret-token");
  });

  it("requires a token", async () => {
    const response = await GET(get(), context());

    expect(response.status).toBe(401);
    expect(bookings.getBooking).not.toHaveBeenCalled();
  });

  it("maps an unknown or mismatched booking to 404", async () => {
    bookings.getBooking.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_NOT_FOUND", message: "This booking link is invalid.", status: 404 },
    });

    const response = await GET(get({ authorization: "Bearer secret-token" }), context());

    expect(response.status).toBe(404);
  });
});
