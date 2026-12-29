import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken, verifyManageToken } from "./manage-token";
import type { ServiceResult } from "./errors";
import { createHold, releaseHold, type CreateHoldRequest } from "./holds";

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
  ensureGuestCustomer: vi.fn(),
  insertHold: vi.fn(),
  insertAppointmentService: vi.fn(),
  deleteAppointment: vi.fn(),
  findHoldAppointment: vi.fn(),
  expireHoldRow: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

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
  prepayRequired: false,
};

const BARBER_A = { id: "d0000000-0000-4000-8000-000000000003", displayName: "Barber A" };
const BARBER_B = { id: "d0000000-0000-4000-8000-000000000004", displayName: "Barber B" };
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const SHA256_HEX = /^[0-9a-f]{64}$/;

const NOW = new Date("2026-12-14T00:00:00.000Z");
const STARTS_AT = "2026-12-14T04:30:00.000Z"; // 10:00 IST Monday

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function busy(staffId: string, startsAt: string, blockedUntil: string) {
  return { staffId, startsAt, blockedUntil, status: "confirmed", holdExpiresAt: null };
}

function twoBarbers() {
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
  data.ensureGuestCustomer.mockResolvedValue({ status: "ok", data: CUSTOMER_ID });
  data.insertHold.mockResolvedValue({ status: "ok", id: HOLD_ID });
  data.insertAppointmentService.mockResolvedValue({ status: "ok", data: true });
  data.deleteAppointment.mockResolvedValue({ status: "ok", data: true });
  data.findHoldAppointment.mockResolvedValue({ status: "ok", data: null });
  data.expireHoldRow.mockResolvedValue({ status: "ok", data: true });
});

describe("createHold", () => {
  it("recomputes price, duration, buffer and expiry on the server and stores only the token hash", async () => {
    const hold = ok(await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW));

    expect(data.insertHold).toHaveBeenCalledWith(
      expect.objectContaining({
        staffId: BARBER_A.id,
        startsAt: STARTS_AT,
        blockedUntil: "2026-12-14T05:05:00.000Z", // 30 min service + 5 min buffer
        holdExpiresAt: "2026-12-14T00:05:00.000Z", // now + 5 min
        durationMinutes: 30,
        pricePaise: 20000,
      }),
    );

    const stored = data.insertHold.mock.calls[0]?.[0] as { manageTokenHash: string };

    expect(stored.manageTokenHash).toMatch(SHA256_HEX);
    expect(stored.manageTokenHash).not.toBe(hold.manageToken);
    expect(verifyManageToken(hold.manageToken, stored.manageTokenHash)).toBe(true);
    expect(hold).toMatchObject({
      id: HOLD_ID,
      staffId: BARBER_A.id,
      pricePaise: 20000,
      durationMinutes: 30,
    });
  });

  it("ignores client-supplied price and duration", async () => {
    const request: CreateHoldRequest & { pricePaise: number; durationMinutes: number } = {
      serviceId: "haircut",
      startsAt: STARTS_AT,
      anyBarber: true,
      pricePaise: 1,
      durationMinutes: 1,
    };

    await createHold(request, NOW);

    expect(data.insertHold).toHaveBeenCalledWith(
      expect.objectContaining({ pricePaise: 20000, durationMinutes: 30 }),
    );
  });

  it("assigns any barber by fewest bookings when the earliest slot ties", async () => {
    twoBarbers();
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [busy(BARBER_A.id, "2026-12-14T05:30:00.000Z", "2026-12-14T06:05:00.000Z")],
    });

    const hold = ok(await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW));

    expect(hold.staffId).toBe(BARBER_B.id);
  });

  it("answers 409 with alternatives when the requested barber is not free", async () => {
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [busy(BARBER_A.id, STARTS_AT, "2026-12-14T05:05:00.000Z")],
    });

    const result = await createHold(
      { serviceId: "haircut", startsAt: STARTS_AT, staffId: BARBER_A.id },
      NOW,
    );

    expect(result.status).toBe("error");
    expect(data.insertHold).not.toHaveBeenCalled();

    if (result.status === "error") {
      expect(result.error.code).toBe("SLOT_TAKEN");
      expect(result.error.status).toBe(409);
      const details = result.error.details as {
        alternatives: { startsAt: string; staffId: string }[];
      };
      expect(details.alternatives.length).toBeGreaterThan(0);
      expect(details.alternatives[0]?.staffId).toBe(BARBER_A.id);
      expect(Date.parse(details.alternatives[0]?.startsAt ?? "")).toBeGreaterThan(
        Date.parse(STARTS_AT),
      );
    }
  });

  it("maps an exclusion-constraint race to 409 SLOT_TAKEN", async () => {
    data.insertHold.mockResolvedValue({ status: "conflict" });

    const result = await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW);

    expect(result.status).toBe("error");

    if (result.status === "error") {
      expect(result.error.code).toBe("SLOT_TAKEN");
      expect(result.error.status).toBe(409);
    }
  });

  it("retries a transient insert failure and answers 409 when the slot is taken meanwhile", async () => {
    data.insertHold
      .mockResolvedValueOnce({ status: "transient" })
      .mockResolvedValueOnce({ status: "conflict" });

    const result = await createHold(
      { serviceId: "haircut", startsAt: STARTS_AT, staffId: BARBER_A.id },
      NOW,
    );

    expect(data.insertHold).toHaveBeenCalledTimes(2);
    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
  });

  it("answers 503 BOOKING_UNAVAILABLE when transient failures persist", async () => {
    data.insertHold.mockResolvedValue({ status: "transient" });

    const result = await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW);

    expect(data.insertHold).toHaveBeenCalledTimes(3);
    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_UNAVAILABLE");
    expect(result.status === "error" ? result.error.status : null).toBe(503);
  });

  it("retries a failed availability read once the database answers again", async () => {
    data.listBusyAppointments.mockResolvedValueOnce({ status: "error" });

    const hold = ok(await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW));

    expect(hold.id).toBe(HOLD_ID);
    expect(data.listBusyAppointments).toHaveBeenCalledTimes(2);
  });

  it("releases abandoned holds before generating slots", async () => {
    await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW);

    expect(data.expireStaleHolds).toHaveBeenCalledWith(NOW.toISOString());
  });

  it("uses the configured hold length", async () => {
    data.getBookingSettings.mockResolvedValue({
      status: "ok",
      data: { ...SETTINGS, holdMinutes: 7 },
    });

    const hold = ok(await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW));

    expect(hold.expiresAt).toBe("2026-12-14T00:07:00.000Z");
  });

  it("cleans up the hold when the service snapshot cannot be written", async () => {
    data.insertAppointmentService.mockResolvedValue({ status: "error" });

    const result = await createHold({ serviceId: "haircut", startsAt: STARTS_AT }, NOW);

    expect(data.deleteAppointment).toHaveBeenCalledWith(HOLD_ID);
    expect(result.status === "error" ? result.error.code : null).toBe("INTERNAL_ERROR");
  });
});

describe("releaseHold", () => {
  const token = "a-manage-token";

  function holdRow(status: string) {
    return {
      status: "ok",
      data: {
        id: HOLD_ID,
        status,
        manageTokenHash: hashManageToken(token),
        holdExpiresAt: "2026-12-14T00:05:00.000Z",
      },
    };
  }

  it("expires a held appointment when the token matches", async () => {
    data.findHoldAppointment.mockResolvedValue(holdRow("held"));

    const released = ok(await releaseHold(HOLD_ID, token));

    expect(data.expireHoldRow).toHaveBeenCalledWith(HOLD_ID);
    expect(released).toEqual({ id: HOLD_ID, status: "expired" });
  });

  it("answers exactly like an unknown id when the token is wrong", async () => {
    data.findHoldAppointment.mockResolvedValue(holdRow("held"));

    const result = await releaseHold(HOLD_ID, "wrong-token");

    expect(data.expireHoldRow).not.toHaveBeenCalled();
    expect(result.status === "error" ? result.error.code : null).toBe("HOLD_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
  });

  it("is idempotent for an already expired hold", async () => {
    data.findHoldAppointment.mockResolvedValue(holdRow("expired"));

    expect(ok(await releaseHold(HOLD_ID, token))).toEqual({ id: HOLD_ID, status: "expired" });
    expect(data.expireHoldRow).not.toHaveBeenCalled();
  });

  it("refuses to release a confirmed booking", async () => {
    data.findHoldAppointment.mockResolvedValue(holdRow("confirmed"));

    const result = await releaseHold(HOLD_ID, token);

    expect(result.status === "error" ? result.error.code : null).toBe("HOLD_NOT_RELEASABLE");
    expect(data.expireHoldRow).not.toHaveBeenCalled();
  });

  it("rejects a malformed id before touching the database", async () => {
    const result = await releaseHold("not-a-uuid", token);

    expect(result.status === "error" ? result.error.code : null).toBe("VALIDATION_ERROR");
    expect(data.findHoldAppointment).not.toHaveBeenCalled();
  });
});

describe("One hold for a combined service", () => {
  const trim = {
    ...SERVICE,
    id: "d0000000-0000-4000-8000-000000000022",
    slug: "beard-trim",
    name: "Beard trim",
    pricePaise: 12000,
    durationMinutes: 20,
  };
  const request = { serviceId: SERVICE.id, additionalServices: [trim.id], startsAt: STARTS_AT };
  beforeEach(() => {
    twoBarbers();
    data.findPublishedService.mockImplementation(async (id: string) => ({
      status: "ok",
      data: id === trim.id ? trim : SERVICE,
    }));
    data.listStaffServices.mockResolvedValue({
      status: "ok",
      data: [
        { staffId: BARBER_A.id, serviceId: SERVICE.id },
        { staffId: BARBER_B.id, serviceId: SERVICE.id },
        { staffId: BARBER_B.id, serviceId: trim.id },
      ],
    });
  });
  it("assigns one qualified barber, charges both prices and buffers once", async () => {
    expect(ok(await createHold(request, NOW))).toMatchObject({
      pricePaise: 32000,
      durationMinutes: 50,
      staffId: BARBER_B.id,
      blockedUntil: "2026-12-14T05:25:00.000Z",
    });
    expect(data.insertHold).toHaveBeenCalledTimes(1);
    expect(data.insertAppointmentService).toHaveBeenCalledWith([
      expect.objectContaining({
        appointmentId: HOLD_ID,
        serviceId: SERVICE.id,
        pricePaise: 20000,
        durationMinutes: 30,
      }),
      expect.objectContaining({
        appointmentId: HOLD_ID,
        serviceId: trim.id,
        pricePaise: 12000,
        durationMinutes: 20,
      }),
    ]);
  });
  it("rejects an unqualified barber and aliases of the same service", async () => {
    expect(await createHold({ ...request, staffId: BARBER_A.id }, NOW)).toMatchObject({
      error: { code: "STAFF_NOT_FOUND" },
    });
    expect(await createHold({ ...request, additionalServices: [SERVICE.slug] }, NOW)).toMatchObject(
      { error: { code: "VALIDATION_ERROR" } },
    );
    expect(data.insertHold).not.toHaveBeenCalled();
  });
  it("rejects a busy interval that overlaps only the combined cleanup buffer", async () => {
    data.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [busy(BARBER_B.id, "2026-12-14T05:20:00Z", "2026-12-14T05:45:00Z")],
    });
    expect(await createHold(request, NOW)).toMatchObject({ error: { code: "SLOT_TAKEN" } });
    expect(data.insertHold).not.toHaveBeenCalled();
  });
  it("never holds the remaining service when a second is unpublished", async () => {
    data.findPublishedService
      .mockResolvedValueOnce({ status: "ok", data: SERVICE })
      .mockResolvedValueOnce({ status: "ok", data: null });
    expect(await createHold(request, NOW)).toMatchObject({ error: { code: "SERVICE_NOT_FOUND" } });
    expect(data.insertHold).not.toHaveBeenCalled();
  });
});
