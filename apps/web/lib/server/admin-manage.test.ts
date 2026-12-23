import { beforeEach, describe, expect, it, vi } from "vitest";

const dal = vi.hoisted(() => ({
  listManageServices: vi.fn(),
  listManageStaff: vi.fn(),
  listManageWorkingHours: vi.fn(),
  listManageTimeOff: vi.fn(),
  listManageHolidays: vi.fn(),
  listManageCoupons: vi.fn(),
  insertService: vi.fn(),
  updateServiceRow: vi.fn(),
  updateServiceActive: vi.fn(),
  updateStaffRow: vi.fn(),
  syncStaffServices: vi.fn(),
  insertWorkingHours: vi.fn(),
  updateWorkingHoursActive: vi.fn(),
  deleteWorkingHoursRow: vi.fn(),
  insertTimeOff: vi.fn(),
  deleteTimeOffRow: vi.fn(),
  insertHoliday: vi.fn(),
  deleteHolidayRow: vi.fn(),
  insertCoupon: vi.fn(),
  updateCouponRow: vi.fn(),
  updateCouponActive: vi.fn(),
}));

const booking = vi.hoisted(() => ({
  insertAuditLog: vi.fn(),
  getBookingSettings: vi.fn(),
  SETTINGS_DEFAULTS: { cleanupBufferMinutes: 5, timeZone: "Asia/Kolkata" },
}));

const a10 = vi.hoisted(() => ({ runBarberAbsenceAutomation: vi.fn() }));

vi.mock("@/lib/data/admin-manage", () => dal);
vi.mock("@/lib/data/booking", () => booking);
vi.mock("@/lib/server/operations-automation", () => a10);

import {
  createCoupon,
  createHoliday,
  createService,
  createTimeOff,
  createWorkingHours,
  loadManageServices,
  removeTimeOff,
  setServiceActive,
  setStaffServices,
  updateService,
  updateStaff,
} from "./admin-manage";

const OWNER = { staffId: "11111111-1111-4111-8111-111111111111", displayName: "Owner", role: "owner" as const };
const RECEPTIONIST = { ...OWNER, role: "receptionist" as const };
const BARBER = { ...OWNER, role: "barber" as const };
const SERVICE_ID = "22222222-2222-4222-8222-222222222222";
const STAFF_ID = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-21T05:00:00.000Z");

const serviceInput = {
  name: "Haircut",
  slug: "haircut",
  description: null,
  category: null,
  pricePaise: 20000,
  durationMinutes: 30,
  isPublished: true,
  isActive: true,
};

/** Narrows a ServiceResult to its error code (or null), for readable assertions. */
function errorCode(result: { status: string; error?: { code: string } }): string | null {
  return result.status === "error" ? (result.error?.code ?? null) : null;
}

beforeEach(() => {
  vi.clearAllMocks();
  booking.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { cleanupBufferMinutes: 5, timeZone: "Asia/Kolkata" },
  });
  booking.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  a10.runBarberAbsenceAutomation.mockResolvedValue({
    affected: 0,
    offered: 0,
    unresolved: 0,
    ownerAlerts: 0,
  });
  dal.insertService.mockResolvedValue({ status: "ok", data: { id: SERVICE_ID } });
  dal.updateServiceRow.mockResolvedValue({ status: "ok", data: { id: SERVICE_ID } });
  dal.updateServiceActive.mockResolvedValue({ status: "ok", data: true });
  dal.updateStaffRow.mockResolvedValue({ status: "ok", data: true });
  dal.syncStaffServices.mockResolvedValue({ status: "ok", data: true });
  dal.insertWorkingHours.mockResolvedValue({ status: "ok", data: { id: "hours-1" } });
  dal.deleteWorkingHoursRow.mockResolvedValue({ status: "ok", data: true });
  dal.deleteTimeOffRow.mockResolvedValue({ status: "ok", data: true });
  dal.insertHoliday.mockResolvedValue({ status: "ok", data: { id: "holiday-1" } });
  dal.deleteHolidayRow.mockResolvedValue({ status: "ok", data: true });
  dal.insertCoupon.mockResolvedValue({ status: "ok", data: { id: "coupon-1" } });
  dal.updateCouponRow.mockResolvedValue({ status: "ok", data: { id: "coupon-1" } });
});

describe("Manage reads", () => {
  it("refuses a non-owner before any database read", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await loadManageServices(actor);

      expect(result).toEqual({
        status: "error",
        error: expect.objectContaining({ code: "FORBIDDEN", status: 403 }),
      });
    }

    expect(dal.listManageServices).not.toHaveBeenCalled();
    expect(booking.getBookingSettings).not.toHaveBeenCalled();
  });

  it("returns the services with the shop-wide buffer for the owner", async () => {
    dal.listManageServices.mockResolvedValue({
      status: "ok",
      data: [{ id: SERVICE_ID, name: "Haircut" }],
    });

    const result = await loadManageServices(OWNER);

    expect(result).toEqual({
      status: "ok",
      data: { services: [{ id: SERVICE_ID, name: "Haircut" }], bufferMinutes: 5 },
    });
  });

  it("reports an unreadable list as unavailable", async () => {
    dal.listManageServices.mockResolvedValue({ status: "error" });

    expect((await loadManageServices(OWNER)).status).toBe("error");
  });
});

describe("Services", () => {
  it("re-validates the canonical shape before writing", async () => {
    const result = await createService(OWNER, { ...serviceInput, pricePaise: -1 });

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
    });
    expect(dal.insertService).not.toHaveBeenCalled();
    expect(booking.insertAuditLog).not.toHaveBeenCalled();
  });

  it("refuses a non-owner before the write", async () => {
    const result = await createService(RECEPTIONIST, serviceInput);

    expect(errorCode(result)).toBe("FORBIDDEN");
    expect(dal.insertService).not.toHaveBeenCalled();
  });

  it("writes the service and audits the stored paise, not a client value", async () => {
    const result = await createService(OWNER, serviceInput);

    expect(result).toEqual({ status: "ok", data: { id: SERVICE_ID } });
    expect(dal.insertService).toHaveBeenCalledWith(serviceInput);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "catalogue.service.create",
        entityTable: "services",
        entityId: SERVICE_ID,
        actorRole: "staff_owner",
        after: expect.objectContaining({ pricePaise: 20000, durationMinutes: 30 }),
      }),
    );
  });

  it("maps a duplicate slug to a 409 the form can explain", async () => {
    dal.insertService.mockResolvedValue({ status: "duplicate" });

    const result = await createService(OWNER, serviceInput);

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "DUPLICATE", status: 409 }),
    });
  });

  it("updates by id and audits an update", async () => {
    const result = await updateService(OWNER, { ...serviceInput, id: SERVICE_ID });

    expect(result.status).toBe("ok");
    expect(dal.updateServiceRow).toHaveBeenCalledWith(SERVICE_ID, serviceInput);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.service.update", entityId: SERVICE_ID }),
    );
  });

  it("names a deactivation as such in the audit log", async () => {
    await setServiceActive(OWNER, { id: SERVICE_ID, isActive: false });

    expect(dal.updateServiceActive).toHaveBeenCalledWith(SERVICE_ID, false);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "catalogue.service.deactivate",
        before: { isActive: true },
        after: { isActive: false },
      }),
    );
  });
});

describe("Staff", () => {
  it("updates the profile fields it owns and audits them", async () => {
    const result = await updateStaff(OWNER, {
      id: STAFF_ID,
      displayName: "Barber A",
      title: "Barber",
      bio: null,
      isBookable: true,
      isActive: true,
    });

    expect(result.status).toBe("ok");
    expect(dal.updateStaffRow).toHaveBeenCalledWith(STAFF_ID, {
      displayName: "Barber A",
      title: "Barber",
      bio: null,
      isBookable: true,
      isActive: true,
    });
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.staff.update", entityId: STAFF_ID }),
    );
  });

  it("audits flags and lengths, never the staff name or title text", async () => {
    await updateStaff(OWNER, {
      id: STAFF_ID,
      displayName: "Barber A",
      title: "Senior Barber",
      bio: null,
      isBookable: true,
      isActive: true,
    });

    const audited = JSON.stringify(booking.insertAuditLog.mock.calls);

    expect(audited).not.toContain("Barber A");
    expect(audited).not.toContain("Senior Barber");
    expect(audited).toContain("displayNameLength");
  });

  it("syncs skills and rejects malformed service ids", async () => {
    await setStaffServices(OWNER, { staffId: STAFF_ID, serviceIds: [SERVICE_ID] });

    expect(dal.syncStaffServices).toHaveBeenCalledWith(STAFF_ID, [SERVICE_ID]);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.staff_services.update" }),
    );

    vi.clearAllMocks();
    const bad = await setStaffServices(OWNER, { staffId: STAFF_ID, serviceIds: ["not-a-uuid"] });

    expect(errorCode(bad)).toBe("VALIDATION_ERROR");
    expect(dal.syncStaffServices).not.toHaveBeenCalled();
  });
});

describe("Working hours", () => {
  it("rejects a range where closing is not after opening", async () => {
    const result = await createWorkingHours(OWNER, {
      staffId: null,
      weekday: 1,
      opensAt: "18:00",
      closesAt: "09:00",
    });

    expect(errorCode(result)).toBe("VALIDATION_ERROR");
    expect(dal.insertWorkingHours).not.toHaveBeenCalled();
  });

  it("writes a valid shift and audits the day", async () => {
    const result = await createWorkingHours(OWNER, {
      staffId: null,
      weekday: 2,
      opensAt: "09:00",
      closesAt: "18:00",
    });

    expect(result.status).toBe("ok");
    expect(dal.insertWorkingHours).toHaveBeenCalledWith({
      staffId: null,
      weekday: 2,
      opensAt: "09:00",
      closesAt: "18:00",
    });
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.working_hours.create", entityId: "hours-1" }),
    );
  });
});

describe("Time off and A10", () => {
  const timeOffRow = {
    id: "time-off-1",
    staffId: STAFF_ID,
    startsAt: "2026-12-21T04:30:00.000Z",
    endsAt: "2026-12-21T10:30:00.000Z",
    reason: null,
  };

  beforeEach(() => {
    dal.insertTimeOff.mockResolvedValue({ status: "ok", data: timeOffRow });
  });

  it("converts shop-local form times to UTC, writes, then runs A10 with the row", async () => {
    a10.runBarberAbsenceAutomation.mockResolvedValue({
      affected: 2,
      offered: 1,
      unresolved: 1,
      ownerAlerts: 1,
    });

    const result = await createTimeOff(
      OWNER,
      {
        staffId: STAFF_ID,
        startsAtLocal: "2026-12-21T10:00",
        endsAtLocal: "2026-12-21T16:00",
        reason: null,
      },
      NOW,
    );

    expect(dal.insertTimeOff).toHaveBeenCalledWith({
      staffId: STAFF_ID,
      startsAt: "2026-12-21T04:30:00.000Z",
      endsAt: "2026-12-21T10:30:00.000Z",
      reason: null,
      createdBy: OWNER.staffId,
    });
    expect(a10.runBarberAbsenceAutomation).toHaveBeenCalledWith({
      timeOffId: timeOffRow.id,
      staffId: STAFF_ID,
      startsAt: timeOffRow.startsAt,
      endsAt: timeOffRow.endsAt,
      now: NOW,
    });
    expect(result).toEqual({
      status: "ok",
      data: {
        timeOff: timeOffRow,
        automation: { affected: 2, offered: 1, unresolved: 1, ownerAlerts: 1 },
      },
    });
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.time_off.create", entityId: timeOffRow.id }),
    );
  });

  it("audits the reason length, never the reason text", async () => {
    dal.insertTimeOff.mockResolvedValue({
      status: "ok",
      data: { ...timeOffRow, reason: "Medical appointment" },
    });

    await createTimeOff(
      OWNER,
      {
        staffId: STAFF_ID,
        startsAtLocal: "2026-12-21T10:00",
        endsAtLocal: "2026-12-21T16:00",
        reason: "Medical appointment",
      },
      NOW,
    );

    const audited = JSON.stringify(booking.insertAuditLog.mock.calls);

    expect(audited).not.toContain("Medical appointment");
    expect(audited).toContain("reasonLength");
  });

  it("does not run A10 when the insert fails", async () => {
    dal.insertTimeOff.mockResolvedValue({ status: "overlap" });

    const result = await createTimeOff(OWNER, {
      staffId: STAFF_ID,
      startsAtLocal: "2026-12-21T10:00",
      endsAtLocal: "2026-12-21T16:00",
      reason: null,
    });

    expect(errorCode(result)).toBe("OVERLAP");
    expect(a10.runBarberAbsenceAutomation).not.toHaveBeenCalled();
  });

  it("keeps the saved row when A10 reports nothing (it never fails the insert)", async () => {
    const result = await createTimeOff(OWNER, {
      staffId: STAFF_ID,
      startsAtLocal: "2026-12-21T10:00",
      endsAtLocal: "2026-12-21T16:00",
      reason: "Lunch",
    });

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.automation.affected : null).toBe(0);
  });

  it("refuses a non-owner and a reversed range before writing", async () => {
    expect(
      errorCode(
        await createTimeOff(RECEPTIONIST, {
          staffId: STAFF_ID,
          startsAtLocal: "2026-12-21T10:00",
          endsAtLocal: "2026-12-21T16:00",
          reason: null,
        }),
      ),
    ).toBe("FORBIDDEN");

    expect(
      errorCode(
        await createTimeOff(OWNER, {
          staffId: STAFF_ID,
          startsAtLocal: "2026-12-21T16:00",
          endsAtLocal: "2026-12-21T10:00",
          reason: null,
        }),
      ),
    ).toBe("VALIDATION_ERROR");
    expect(dal.insertTimeOff).not.toHaveBeenCalled();
  });

  it("deletes and audits", async () => {
    const TIME_OFF_ID = "44444444-4444-4444-8444-444444444444";
    const result = await removeTimeOff(OWNER, TIME_OFF_ID);

    expect(result.status).toBe("ok");
    expect(dal.deleteTimeOffRow).toHaveBeenCalledWith(TIME_OFF_ID);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.time_off.delete", entityId: TIME_OFF_ID }),
    );
  });
});

describe("Holidays", () => {
  it("stores a closed day with no times", async () => {
    await createHoliday(OWNER, {
      holidayDate: "2027-01-15",
      name: "Shop closed",
      isClosed: true,
      opensAt: "",
      closesAt: "",
    });

    expect(dal.insertHoliday).toHaveBeenCalledWith({
      holidayDate: "2027-01-15",
      name: "Shop closed",
      isClosed: true,
      opensAt: null,
      closesAt: null,
    });
  });

  it("needs both times for a special-hours day", async () => {
    const result = await createHoliday(OWNER, {
      holidayDate: "2027-01-15",
      name: "Short day",
      isClosed: false,
      opensAt: "10:00",
      closesAt: "",
    });

    expect(errorCode(result)).toBe("VALIDATION_ERROR");
    expect(dal.insertHoliday).not.toHaveBeenCalled();
  });
});

describe("Coupons", () => {
  const base = {
    code: "newyear",
    description: null,
    discountType: "percent" as const,
    discountValue: "10",
    maxDiscountRupees: "100",
    minOrderRupees: "500",
    validFromLocal: "",
    validUntilLocal: "",
    maxRedemptions: "50",
    isActive: true,
  };

  it("stores a percentage coupon with paise amounts from rupee text", async () => {
    await createCoupon(OWNER, base);

    expect(dal.insertCoupon).toHaveBeenCalledWith({
      code: "NEWYEAR",
      description: null,
      discountType: "percent",
      discountValue: 10,
      maxDiscountPaise: 10000,
      minOrderPaise: 50000,
      validFrom: null,
      validUntil: null,
      maxRedemptions: 50,
      isActive: true,
    });
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogue.coupon.create" }),
    );
  });

  it("converts a fixed discount from rupees and drops the percent cap", async () => {
    await createCoupon(OWNER, {
      ...base,
      discountType: "fixed",
      discountValue: "150.50",
      maxDiscountRupees: "",
    });

    expect(dal.insertCoupon).toHaveBeenCalledWith(
      expect.objectContaining({ discountType: "fixed", discountValue: 15050, maxDiscountPaise: null }),
    );
  });

  it("rejects an out-of-range percentage and a duplicate code", async () => {
    expect(errorCode(await createCoupon(OWNER, { ...base, discountValue: "101" }))).toBe(
      "VALIDATION_ERROR",
    );

    dal.insertCoupon.mockResolvedValue({ status: "duplicate" });

    expect(errorCode(await createCoupon(OWNER, base))).toBe("DUPLICATE");
  });
});
