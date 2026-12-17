import { beforeEach, describe, expect, it, vi } from "vitest";

const calendar = vi.hoisted(() => ({ getBookingCalendar: vi.fn() }));

vi.mock("@/lib/server/booking-calendar", () => calendar);

const rateLimit = vi.hoisted(() => ({
  checkManageAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET } from "./route";

const BOOKING_ID = "d0000000-0000-4000-8000-000000000071";

function get(query = `?token=secret-token`): Request {
  return new Request(`http://localhost/api/v1/bookings/${BOOKING_ID}/calendar.ics${query}`);
}

function context(id = BOOKING_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue("203.0.113.7");
  rateLimit.checkManageAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  calendar.getBookingCalendar.mockResolvedValue({
    status: "ok",
    data: { ics: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", filename: "honeyglow-booking-x.ics" },
  });
});

describe("GET /api/v1/bookings/[id]/calendar.ics", () => {
  it("returns the calendar file as a download", async () => {
    const response = await GET(get(), context());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="honeyglow-booking-x.ics"',
    );
    await expect(response.text()).resolves.toContain("BEGIN:VCALENDAR");
    expect(rateLimit.checkManageAttemptLimit).toHaveBeenCalledWith("203.0.113.7");
    expect(calendar.getBookingCalendar).toHaveBeenCalledWith({
      id: BOOKING_ID,
      token: "secret-token",
      now: expect.any(Date),
    });
  });

  it("requires the token", async () => {
    const response = await GET(get(""), context());

    expect(response.status).toBe(401);
    expect(rateLimit.checkManageAttemptLimit).not.toHaveBeenCalled();
    expect(calendar.getBookingCalendar).not.toHaveBeenCalled();
  });

  it("maps a wrong token to 404", async () => {
    calendar.getBookingCalendar.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_NOT_FOUND", message: "This booking link is invalid.", status: 404 },
    });

    const response = await GET(get("?token=wrong"), context());

    expect(response.status).toBe(404);
  });

  it("returns 429 when the manage budget is exhausted", async () => {
    rateLimit.checkManageAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many attempts.", status: 429 },
    });

    const response = await GET(get(), context());

    expect(response.status).toBe(429);
    expect(calendar.getBookingCalendar).not.toHaveBeenCalled();
  });
});
