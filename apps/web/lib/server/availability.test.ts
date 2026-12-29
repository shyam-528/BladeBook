import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceResult } from "@/lib/server/errors";

const data = vi.hoisted(() => ({
  findPublishedService: vi.fn(),
  getBookingSettings: vi.fn(),
  listBookableStaff: vi.fn(),
  listStaffServices: vi.fn(),
  listWorkingHours: vi.fn(),
  listHolidays: vi.fn(),
  listTimeOff: vi.fn(),
  listBusyAppointments: vi.fn(),
  expireStaleHolds: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

import { getNextAvailability, getAvailability, buildAvailability } from "./availability";
import type { BookingContext } from "./booking-context";

const SERVICE = {
  id: "d0000000-0000-4000-8000-000000000021",
  slug: "haircut",
  name: "Haircut",
  pricePaise: 20000,
  durationMinutes: 30,
};

const SETTINGS = {
  timeZone: "Asia/Kolkata",
  slotStepMinutes: 15,
  cleanupBufferMinutes: 5,
  bookAheadDays: 30,
  minNoticeMinutes: 30,
  holdMinutes: 5,
  freeCancelHours: 2,
  depositPaise: 10000,
  depositAfterNoShows: 2,
  depositNoShowWindowDays: 90,
  waitlistClaimMinutes: 15,
  maxUpcomingBookingsPerMobile: 2,
  prepayRequired: false,
};

const BARBER_A = { id: "d0000000-0000-4000-8000-000000000003", displayName: "Barber A" };
const BARBER_B = { id: "d0000000-0000-4000-8000-000000000004", displayName: "Barber B" };

/** Monday 14 Dec 2026, just after local midnight: nothing is in the past. */
const NOW = new Date("2026-12-14T00:00:00.000Z");
const MONDAY = "2026-12-14";

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function busy(
  staffId: string,
  startsAt: string,
  blockedUntil: string,
  status = "confirmed",
  holdExpiresAt: string | null = null,
) {
  return { staffId, startsAt, blockedUntil, status, holdExpiresAt };
}

beforeEach(() => {
  vi.clearAllMocks();
  data.findPublishedService.mockResolvedValue({ status: "ok", data: SERVICE });
  data.getBookingSettings.mockResolvedValue({ status: "ok", data: SETTINGS });
  data.listBookableStaff.mockResolvedValue({ status: "ok", data: [BARBER_A] });
  data.listStaffServices.mockResolvedValue({
    status: "ok",
    data: [{ staffId: BARBER_A.id, serviceId: SERVICE.id }],
  });
  data.listWorkingHours.mockResolvedValue({
    status: "ok",
    data: [{ staffId: BARBER_A.id, weekday: 1, opensAt: "09:00", closesAt: "18:00" }],
  });
  data.listHolidays.mockResolvedValue({ status: "ok", data: [] });
  data.listTimeOff.mockResolvedValue({ status: "ok", data: [] });
  data.listBusyAppointments.mockResolvedValue({ status: "ok", data: [] });
  data.expireStaleHolds.mockResolvedValue({ status: "ok", data: 0 });
});

describe("GET availability (service)", () => {
  it("generates slots from the barber's real working hours", async () => {
    const result = ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW));
    const barber = result.barbers[0];

    expect(barber).toBeDefined();
    expect(barber?.slots[0]).toBe("2026-12-14T03:30:00.000Z"); // 09:00 IST
    // 30 min service + 5 min buffer must end by 18:00: last start 17:15 IST.
    expect(barber?.slots.at(-1)).toBe("2026-12-14T11:45:00.000Z");
    expect(barber?.slots).toHaveLength(34);
    expect(result.anyBarber[0]?.staffId).toBe(BARBER_A.id);
  });

  it("falls back to shop-wide hours when the barber has none", async () => {
    data.listWorkingHours.mockResolvedValue({
      status: "ok",
      data: [{ staffId: null, weekday: 1, opensAt: "07:00", closesAt: "20:00" }],
    });

    const result = ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW));

    expect(result.barbers[0]?.slots[0]).toBe("2026-12-14T01:30:00.000Z"); // 07:00 IST
  });

  it("removes slots that overlap an existing appointment, including the buffer", async () => {
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [busy(BARBER_A.id, "2026-12-14T04:30:00.000Z", "2026-12-14T05:05:00.000Z")],
    });

    const result = ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW));
    const slots = new Set(result.barbers[0]?.slots ?? []);

    expect(slots.has("2026-12-14T04:00:00.000Z")).toBe(false); // 09:30, overlaps
    expect(slots.has("2026-12-14T04:30:00.000Z")).toBe(false); // 10:00, exact
    expect(slots.has("2026-12-14T04:45:00.000Z")).toBe(false); // 10:15, overlaps
    expect(slots.has("2026-12-14T05:15:00.000Z")).toBe(true); // 10:45, after buffer
  });

  it("ignores a held row whose hold expired but keeps an active one", async () => {
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [
        busy(
          BARBER_A.id,
          "2026-12-14T04:30:00.000Z",
          "2026-12-14T05:05:00.000Z",
          "held",
          "2026-12-13T23:00:00.000Z",
        ),
        busy(
          BARBER_A.id,
          "2026-12-14T07:30:00.000Z",
          "2026-12-14T08:05:00.000Z",
          "held",
          "2026-12-14T23:00:00.000Z",
        ),
      ],
    });

    const slots = new Set(
      ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW)).barbers[0]
        ?.slots ?? [],
    );

    expect(slots.has("2026-12-14T04:30:00.000Z")).toBe(true);
    expect(slots.has("2026-12-14T07:30:00.000Z")).toBe(false);
  });

  it("returns no slots on a closed holiday", async () => {
    data.listHolidays.mockResolvedValue({
      status: "ok",
      data: [{ date: MONDAY, isClosed: true, opensAt: null, closesAt: null }],
    });

    const result = ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW));

    expect(result.barbers[0]?.slots).toEqual([]);
    expect(result.anyBarber).toEqual([]);
  });

  it("assigns any-barber by earliest slot then fewest bookings that day", async () => {
    data.listBookableStaff.mockResolvedValue({ status: "ok", data: [BARBER_A, BARBER_B] });
    data.listStaffServices.mockResolvedValue({
      status: "ok",
      data: [
        { staffId: BARBER_A.id, serviceId: SERVICE.id },
        { staffId: BARBER_B.id, serviceId: SERVICE.id },
      ],
    });
    data.listWorkingHours.mockResolvedValue({
      status: "ok",
      data: [
        { staffId: BARBER_A.id, weekday: 1, opensAt: "09:00", closesAt: "18:00" },
        { staffId: BARBER_B.id, weekday: 1, opensAt: "09:00", closesAt: "18:00" },
      ],
    });
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [busy(BARBER_A.id, "2026-12-14T05:30:00.000Z", "2026-12-14T06:05:00.000Z")],
    });

    const result = ok(await getAvailability({ service: "haircut", from: MONDAY, to: MONDAY }, NOW));
    const first = result.anyBarber[0];

    expect(first?.startsAt).toBe("2026-12-14T03:30:00.000Z");
    expect(first?.staffId).toBe(BARBER_B.id);
  });

  it("filters to one barber and rejects an unknown staff id", async () => {
    const filtered = ok(
      await getAvailability(
        { service: "haircut", from: MONDAY, to: MONDAY, staffId: BARBER_A.id },
        NOW,
      ),
    );

    expect(filtered.barbers.map((barber) => barber.staffId)).toEqual([BARBER_A.id]);

    const unknown = await getAvailability(
      { service: "haircut", from: MONDAY, to: MONDAY, staffId: BARBER_B.id },
      NOW,
    );

    expect(unknown.status).toBe("error");

    if (unknown.status === "error") {
      expect(unknown.error.code).toBe("STAFF_NOT_FOUND");
      expect(unknown.error.status).toBe(404);
    }
  });

  it("returns 404 for an unknown service and 503 when data cannot load", async () => {
    data.findPublishedService.mockResolvedValue({ status: "ok", data: null });

    const missing = await getAvailability({ service: "nope", from: MONDAY, to: MONDAY }, NOW);

    expect(missing.status === "error" ? missing.error.code : null).toBe("SERVICE_NOT_FOUND");

    data.findPublishedService.mockResolvedValue({ status: "ok", data: SERVICE });
    data.getBookingSettings.mockResolvedValue({ status: "error" });

    const unavailable = await getAvailability(
      { service: "haircut", from: MONDAY, to: MONDAY },
      NOW,
    );

    expect(unavailable.status === "error" ? unavailable.error.code : null).toBe(
      "BOOKING_UNAVAILABLE",
    );
  });
});

describe("buildAvailability overrides (reschedule)", () => {
  const OTHER_SERVICE = "d0000000-0000-4000-8000-000000000022";

  function context(overrides: Partial<BookingContext> = {}): BookingContext {
    return {
      service: SERVICE,
      settings: SETTINGS,
      staff: [BARBER_A],
      staffServices: [{ staffId: BARBER_A.id, serviceId: SERVICE.id }],
      workingHours: [{ staffId: BARBER_A.id, weekday: 1, opensAt: "09:00", closesAt: "18:00" }],
      holidays: [],
      timeOff: [],
      busy: [],
      ...overrides,
    };
  }

  it("requires the barber to perform every service in the appointment", () => {
    const result = buildAvailability(
      context(),
      { service: SERVICE.id, from: MONDAY, to: MONDAY, staffId: BARBER_A.id },
      NOW,
      { requiredServiceIds: [SERVICE.id, OTHER_SERVICE] },
    );

    expect(result.status === "error" ? result.error.code : null).toBe("STAFF_NOT_FOUND");
  });

  it("generates slots for the total duration instead of one service", () => {
    const request = { service: SERVICE.id, from: MONDAY, to: MONDAY };

    const single = ok(buildAvailability(context(), request, NOW));
    const multi = ok(buildAvailability(context(), request, NOW, { durationMinutes: 60 }));

    expect(multi.service.durationMinutes).toBe(60);
    expect(multi.barbers[0]?.slots.length).toBeLessThan(single.barbers[0]?.slots.length ?? 0);
    expect(multi.barbers[0]?.slots[0]).toBe(single.barbers[0]?.slots[0]);
  });
});

describe("Live opening preview", () => {
  it("skips a fully booked day, ignores expired holds and reads only once", async () => {
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [
        busy(BARBER_A.id, "2026-12-14T03:30:00Z", "2026-12-14T12:30:00Z"),
        busy(
          BARBER_A.id,
          "2026-12-21T03:30:00Z",
          "2026-12-21T12:30:00Z",
          "held",
          "2026-12-13T01:00:00Z",
        ),
      ],
    });
    const answer = ok(
      await getNextAvailability(
        { service: SERVICE.id, from: MONDAY, to: "2026-12-21", staffId: BARBER_A.id },
        NOW,
      ),
    );
    expect(answer.next).toEqual({ startsAt: "2026-12-21T03:30:00.000Z", staffId: BARBER_A.id });
    expect(data.listBusyAppointments).toHaveBeenCalledTimes(1);
    expect(data.expireStaleHolds).not.toHaveBeenCalled();
  });
  it("represents a closed day and no qualified barber separately", async () => {
    const query = { service: SERVICE.id, from: "2026-12-15", to: "2026-12-15" };
    expect(ok(await getNextAvailability(query, NOW))).toMatchObject({
      next: null,
      eligibleStaffIds: [BARBER_A.id],
    });
    data.listStaffServices.mockResolvedValue({ status: "ok", data: [] });
    expect(ok(await getNextAvailability(query, NOW))).toMatchObject({
      next: null,
      eligibleStaffIds: [],
    });
  });
});
