import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken } from "./manage-token";

const bookingData = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  findStaffName: vi.fn(),
  listAppointmentServices: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

import { getBookingCalendar } from "./booking-calendar";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const BOOKING_ID = "d0000000-0000-4000-8000-000000000071";
const TOKEN = "manage-token-123";

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    status: "confirmed",
    manageTokenHash: hashManageToken(TOKEN),
    holdExpiresAt: null,
    customerId: "customer-1",
    staffId: "staff-1",
    startsAt: "2026-12-18T04:30:00.000Z",
    blockedUntil: "2026-12-18T05:05:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  bookingData.listAppointmentServices.mockResolvedValue({
    status: "ok",
    data: [
      {
        serviceId: "service-1",
        serviceName: "Haircut",
        pricePaise: 20000,
        durationMinutes: 30,
        quantity: 1,
      },
    ],
  });
});

describe("getBookingCalendar", () => {
  it("builds the file only for the matching manage token", async () => {
    const result = await getBookingCalendar({ id: BOOKING_ID, token: TOKEN, now: NOW });

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      throw new Error("expected ok");
    }

    expect(result.data.filename).toBe(`honeyglow-booking-${BOOKING_ID}.ics`);
    expect(result.data.ics).toContain("BEGIN:VEVENT");
    expect(result.data.ics).toContain("DTSTART:20261218T043000Z");
    expect(result.data.ics).toContain("SUMMARY:Haircut at HoneyGlow");
  });

  it("answers a wrong token exactly like an unknown id", async () => {
    await expect(
      getBookingCalendar({ id: BOOKING_ID, token: "wrong", now: NOW }),
    ).resolves.toMatchObject({
      status: "error",
      error: { code: "BOOKING_NOT_FOUND", status: 404 },
    });

    bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: null });

    await expect(
      getBookingCalendar({ id: BOOKING_ID, token: TOKEN, now: NOW }),
    ).resolves.toMatchObject({
      status: "error",
      error: { code: "BOOKING_NOT_FOUND", status: 404 },
    });
  });

  it("rejects a malformed id before any read", async () => {
    await expect(
      getBookingCalendar({ id: "not-a-uuid", token: TOKEN, now: NOW }),
    ).resolves.toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR", status: 400 } });
    expect(bookingData.findAppointmentById).not.toHaveBeenCalled();
  });

  it("refuses a cancelled booking", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "cancelled" }),
    });

    await expect(
      getBookingCalendar({ id: BOOKING_ID, token: TOKEN, now: NOW }),
    ).resolves.toMatchObject({
      status: "error",
      error: { code: "BOOKING_NOT_ACTIVE", status: 409 },
    });
  });
});
