import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const manage = vi.hoisted(() => ({
  createService: vi.fn(),
  updateService: vi.fn(),
  setServiceActive: vi.fn(),
  updateStaff: vi.fn(),
  setStaffServices: vi.fn(),
  createWorkingHours: vi.fn(),
  setWorkingHoursActive: vi.fn(),
  removeWorkingHours: vi.fn(),
  createTimeOff: vi.fn(),
  removeTimeOff: vi.fn(),
  createHoliday: vi.fn(),
  removeHoliday: vi.fn(),
  createCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  setCouponActive: vi.fn(),
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-manage", () => manage);
vi.mock("next/cache", () => cache);

import {
  createHolidayAction,
  createTimeOffAction,
  createWorkingHoursAction,
  deleteWorkingHoursAction,
  saveCouponAction,
  saveServiceAction,
  saveStaffServicesAction,
  setServiceActiveAction,
} from "./manage-actions";
import { initialManageActionState } from "./manage-action-state";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const SERVICE_ID = "11111111-1111-4111-8111-111111111111";
const STAFF_ID = "33333333-3333-4333-8333-333333333333";

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        data.append(key, item);
      }
    } else {
      data.set(key, value);
    }
  }

  return data;
}

const serviceForm = {
  name: "Haircut",
  slug: "haircut",
  description: "",
  category: "",
  priceRupees: "199.50",
  durationMinutes: "30",
  isPublished: "on",
  isActive: "on",
};

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  manage.createService.mockResolvedValue({ status: "ok", data: { id: SERVICE_ID } });
  manage.updateService.mockResolvedValue({ status: "ok", data: { id: SERVICE_ID } });
  manage.setServiceActive.mockResolvedValue({ status: "ok", data: true });
  manage.createTimeOff.mockResolvedValue({
    status: "ok",
    data: {
      timeOff: { id: "time-off-1" },
      automation: { affected: 2, offered: 1, unresolved: 1, ownerAlerts: 1 },
    },
  });
  manage.createWorkingHours.mockResolvedValue({ status: "ok", data: { id: "hours-1" } });
  manage.removeWorkingHours.mockResolvedValue({ status: "ok", data: true });
  manage.createHoliday.mockResolvedValue({ status: "ok", data: { id: "holiday-1" } });
  manage.createCoupon.mockResolvedValue({ status: "ok", data: { id: "coupon-1" } });
  manage.setStaffServices.mockResolvedValue({ status: "ok", data: true });
});

describe("saveServiceAction", () => {
  it("guards first, converts rupees to paise server-side and revalidates", async () => {
    const state = await saveServiceAction(initialManageActionState, form(serviceForm));

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("manage");
    expect(manage.createService).toHaveBeenCalledWith(ACTOR, {
      name: "Haircut",
      slug: "haircut",
      description: null,
      category: null,
      pricePaise: 19950,
      durationMinutes: 30,
      isPublished: true,
      isActive: true,
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/manage", "layout");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(state).toEqual({ outcome: "success", code: "created" });
  });

  it("rejects a bad rupee amount with a field error before the service", async () => {
    const state = await saveServiceAction(
      initialManageActionState,
      form({ ...serviceForm, priceRupees: "12.345" }),
    );

    expect(state.outcome).toBe("error");
    expect(state.code).toBe("validation");
    expect(state.fieldErrors?.priceRupees).toBeDefined();
    expect(manage.createService).not.toHaveBeenCalled();
  });

  it("updates when an id is present", async () => {
    await saveServiceAction(initialManageActionState, form({ ...serviceForm, id: SERVICE_ID }));

    expect(manage.updateService).toHaveBeenCalledWith(ACTOR, {
      id: SERVICE_ID,
      name: "Haircut",
      slug: "haircut",
      description: null,
      category: null,
      pricePaise: 19950,
      durationMinutes: 30,
      isPublished: true,
      isActive: true,
    });
  });

  it("never reaches the service when the guard redirects", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/login"));

    await expect(
      saveServiceAction(initialManageActionState, form(serviceForm)),
    ).rejects.toThrow("redirect:/admin/login");
    expect(manage.createService).not.toHaveBeenCalled();
  });
});

describe("setServiceActiveAction", () => {
  it("passes the requested state and reports a deactivation", async () => {
    const state = await setServiceActiveAction(
      initialManageActionState,
      form({ id: SERVICE_ID, isActive: "false" }),
    );

    expect(manage.setServiceActive).toHaveBeenCalledWith(ACTOR, {
      id: SERVICE_ID,
      isActive: false,
    });
    expect(state).toEqual({ outcome: "success", code: "deactivated" });
  });

  it("maps a duplicate code from the service", async () => {
    manage.setServiceActive.mockResolvedValue({
      status: "error",
      error: { code: "DUPLICATE", message: "raw", status: 409 },
    });

    expect(
      await setServiceActiveAction(initialManageActionState, form({ id: SERVICE_ID, isActive: "true" })),
    ).toEqual({ outcome: "error", code: "duplicate" });
  });
});

describe("createTimeOffAction", () => {
  it("reports the A10 counts in the success state", async () => {
    const state = await createTimeOffAction(
      initialManageActionState,
      form({
        staffId: STAFF_ID,
        startsAtLocal: "2026-12-21T10:00",
        endsAtLocal: "2026-12-21T16:00",
        reason: "",
      }),
    );

    expect(manage.createTimeOff).toHaveBeenCalledWith(
      ACTOR,
      expect.objectContaining({ staffId: STAFF_ID, reason: null }),
      expect.any(Date),
    );
    expect(state).toEqual({
      outcome: "success",
      code: "timeOffCreated",
      values: { affected: "2", offered: "1", unresolved: "1", ownerAlerts: "1" },
    });
  });

  it("maps an overlap to its own message", async () => {
    manage.createTimeOff.mockResolvedValue({
      status: "error",
      error: { code: "OVERLAP", message: "raw", status: 409 },
    });

    expect(
      await createTimeOffAction(
        initialManageActionState,
        form({
          staffId: STAFF_ID,
          startsAtLocal: "2026-12-21T10:00",
          endsAtLocal: "2026-12-21T16:00",
        }),
      ),
    ).toEqual({ outcome: "error", code: "overlap" });
  });
});

describe("other actions", () => {
  it("validates a working-hours range in the action too", async () => {
    const state = await createWorkingHoursAction(
      initialManageActionState,
      form({ staffId: "", weekday: "1", opensAt: "18:00", closesAt: "09:00" }),
    );

    expect(state.fieldErrors?.closesAt).toBeDefined();
    expect(manage.createWorkingHours).not.toHaveBeenCalled();
  });

  it("rejects a malformed row id on delete", async () => {
    expect(
      await deleteWorkingHoursAction(initialManageActionState, form({ id: "nope" })),
    ).toEqual(expect.objectContaining({ outcome: "error", code: "validation" }));
    expect(manage.removeWorkingHours).not.toHaveBeenCalled();
  });

  it("normalises a coupon code and reads checkbox state", async () => {
    await saveCouponAction(
      initialManageActionState,
      form({
        code: "newyear",
        description: "",
        discountType: "percent",
        discountValue: "10",
        maxDiscountRupees: "",
        minOrderRupees: "",
        validFromLocal: "",
        validUntilLocal: "",
        maxRedemptions: "",
        isActive: "on",
      }),
    );

    expect(manage.createCoupon).toHaveBeenCalledWith(
      ACTOR,
      expect.objectContaining({ code: "NEWYEAR", isActive: true, discountValue: "10" }),
    );
  });

  it("passes every ticked service id", async () => {
    await saveStaffServicesAction(
      initialManageActionState,
      form({ staffId: STAFF_ID, serviceIds: [SERVICE_ID, "22222222-2222-4222-8222-222222222222"] }),
    );

    expect(manage.setStaffServices).toHaveBeenCalledWith(ACTOR, {
      staffId: STAFF_ID,
      serviceIds: [SERVICE_ID, "22222222-2222-4222-8222-222222222222"],
    });
  });

  it("maps a closed holiday with no times", async () => {
    await createHolidayAction(
      initialManageActionState,
      form({ holidayDate: "2027-01-15", name: "Closed", isClosed: "on" }),
    );

    expect(manage.createHoliday).toHaveBeenCalledWith(ACTOR, {
      holidayDate: "2027-01-15",
      name: "Closed",
      isClosed: true,
      opensAt: "",
      closesAt: "",
    });
  });
});
