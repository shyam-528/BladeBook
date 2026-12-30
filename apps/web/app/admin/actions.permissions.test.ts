import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminArea, StaffRole } from "@/lib/admin/roles";
import { canAccessArea } from "@/lib/admin/roles";
import { can, type AdminPermission } from "@/lib/admin/permissions";
import { inventoryAction } from "./inventory-actions";

/**
 * Action-level half of the permission matrix.
 *
 * Every server action is called as each of the three roles. The guard is the
 * real decision path (`canAccessArea`, itself driven by the matrix), mocked
 * only at the Next.js boundary: a denied role gets the redirect the real guard
 * throws, and the action's service must not run. An allowed role must reach
 * exactly that service.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
    this.name = "RedirectError";
  }
}

const auth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
const todayService = vi.hoisted(() => ({
  collectPayment: vi.fn(),
  changeAppointmentStatus: vi.fn(),
  createPhoneBooking: vi.fn(),
  manageWalkin: vi.fn(),
}));
const manageService = vi.hoisted(() => ({
  createCoupon: vi.fn(),
  createHoliday: vi.fn(),
  createService: vi.fn(),
  createTimeOff: vi.fn(),
  createWorkingHours: vi.fn(),
  removeHoliday: vi.fn(),
  removeTimeOff: vi.fn(),
  removeWorkingHours: vi.fn(),
  setCouponActive: vi.fn(),
  setServiceActive: vi.fn(),
  setStaffServices: vi.fn(),
  setWorkingHoursActive: vi.fn(),
  updateCoupon: vi.fn(),
  updateService: vi.fn(),
  updateStaff: vi.fn(),
}));
const inventory = vi.hoisted(() => ({ changeInventory: vi.fn() }));
vi.mock("@/lib/server/admin-inventory", () => inventory);
const customersService = vi.hoisted(() => ({
  revealCustomerMobile: vi.fn(),
  saveCustomerNotes: vi.fn(),
}));
const automationsService = vi.hoisted(() => ({
  sendTestAutomationMessage: vi.fn(),
  setAutomationEnabled: vi.fn(),
  updateAutomationTiming: vi.fn(),
}));
const moneyService = vi.hoisted(() => ({ createExpense: vi.fn() }));

vi.mock("@/lib/admin/auth", () => auth);
vi.mock("next/cache", () => cache);
vi.mock("@/lib/server/admin-today", () => todayService);
vi.mock("@/lib/server/admin-manage", () => manageService);
vi.mock("@/lib/server/admin-customers", () => customersService);
vi.mock("@/lib/server/admin-automations", () => automationsService);
vi.mock("@/lib/server/admin-money", () => moneyService);

import {
  collectPaymentAction,
  appointmentStatusAction,
  phoneBookingAction,
  walkinAction,
} from "./today-actions";
import {
  createHolidayAction,
  createTimeOffAction,
  createWorkingHoursAction,
  deleteHolidayAction,
  deleteTimeOffAction,
  deleteWorkingHoursAction,
  saveCouponAction,
  saveServiceAction,
  saveStaffAction,
  saveStaffServicesAction,
  setCouponActiveAction,
  setServiceActiveAction,
  setWorkingHoursActiveAction,
} from "./manage-actions";
import { revealCustomerMobileAction, saveCustomerNoteAction } from "./customers-actions";
import {
  sendTestAutomationMessageAction,
  setAutomationEnabledAction,
  updateAutomationTimingAction,
} from "./automations-actions";
import { createExpenseAction } from "./money-actions";
import { initialTodayActionState } from "./today-action-state";
import { initialManageActionState } from "./manage-action-state";
import { initialCustomerActionState } from "./customers-action-state";
import { initialAutomationActionState } from "./automations-action-state";
import { initialMoneyActionState } from "./money-action-state";

let currentRole: StaffRole = "owner";

const ACTOR: Record<StaffRole, { staffId: string; displayName: string; role: StaffRole }> = {
  owner: { staffId: "staff-owner", displayName: "Demo Owner", role: "owner" },
  receptionist: { staffId: "staff-desk", displayName: "Demo Receptionist", role: "receptionist" },
  barber: { staffId: "staff-barber", displayName: "Demo Barber", role: "barber" },
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

interface ActionCase {
  id: string;
  permission: AdminPermission;
  area: AdminArea;
  service: ReturnType<typeof vi.fn>;
  call: () => Promise<unknown>;
}

const CASES: ActionCase[] = [
  {
    id: "today.collect_payment",
    permission: "today.collect_payment",
    area: "today",
    service: todayService.collectPayment,
    call: () =>
      collectPaymentAction(
        null,
        form({ appointmentId: ID, method: "cash", expectedPaise: "20000" }),
      ),
  },
  {
    id: "today.appointment_status",
    permission: "today.appointment_status",
    area: "today",
    service: todayService.changeAppointmentStatus,
    call: () =>
      appointmentStatusAction(
        initialTodayActionState,
        form({ appointmentId: ID, action: "check_in" }),
      ),
  },
  {
    id: "today.phone_booking",
    permission: "today.phone_booking",
    area: "today",
    service: todayService.createPhoneBooking,
    call: () =>
      phoneBookingAction(
        initialTodayActionState,
        form({
          fullName: "Test Customer",
          mobile: "9876543210",
          serviceId: ID,
          date: "2026-12-22",
          time: "10:00",
        }),
      ),
  },
  {
    id: "today.walkin_manage",
    permission: "today.walkin_manage",
    area: "today",
    service: todayService.manageWalkin,
    call: () => walkinAction(initialTodayActionState, form({ action: "call_next" })),
  },
  {
    id: "manage.service.create",
    permission: "manage.service.create",
    area: "manage",
    service: manageService.createService,
    call: () =>
      saveServiceAction(
        initialManageActionState,
        form({
          name: "Haircut",
          slug: "haircut",
          priceRupees: "200",
          durationMinutes: "30",
          isPublished: "on",
          isActive: "on",
        }),
      ),
  },
  {
    id: "manage.service.update",
    permission: "manage.service.update",
    area: "manage",
    service: manageService.updateService,
    call: () =>
      saveServiceAction(
        initialManageActionState,
        form({
          id: ID,
          name: "Haircut",
          slug: "haircut",
          priceRupees: "200",
          durationMinutes: "30",
          isPublished: "on",
          isActive: "on",
        }),
      ),
  },
  {
    id: "manage.service.toggle",
    permission: "manage.service.toggle",
    area: "manage",
    service: manageService.setServiceActive,
    call: () =>
      setServiceActiveAction(initialManageActionState, form({ id: ID, isActive: "true" })),
  },
  {
    id: "manage.staff.update",
    permission: "manage.staff.update",
    area: "manage",
    service: manageService.updateStaff,
    call: () =>
      saveStaffAction(
        initialManageActionState,
        form({ id: ID, displayName: "Barber A", isBookable: "on", isActive: "on" }),
      ),
  },
  {
    id: "manage.staff_services.update",
    permission: "manage.staff_services.update",
    area: "manage",
    service: manageService.setStaffServices,
    call: () =>
      saveStaffServicesAction(
        initialManageActionState,
        form({ staffId: ID, serviceIds: OTHER_ID }),
      ),
  },
  {
    id: "manage.working_hours.create",
    permission: "manage.working_hours.create",
    area: "manage",
    service: manageService.createWorkingHours,
    call: () =>
      createWorkingHoursAction(
        initialManageActionState,
        form({ staffId: ID, weekday: "1", opensAt: "09:00", closesAt: "18:00" }),
      ),
  },
  {
    id: "manage.working_hours.toggle",
    permission: "manage.working_hours.toggle",
    area: "manage",
    service: manageService.setWorkingHoursActive,
    call: () =>
      setWorkingHoursActiveAction(initialManageActionState, form({ id: ID, isActive: "true" })),
  },
  {
    id: "manage.working_hours.delete",
    permission: "manage.working_hours.delete",
    area: "manage",
    service: manageService.removeWorkingHours,
    call: () => deleteWorkingHoursAction(initialManageActionState, form({ id: ID })),
  },
  {
    id: "manage.time_off.create",
    permission: "manage.time_off.create",
    area: "manage",
    service: manageService.createTimeOff,
    call: () =>
      createTimeOffAction(
        initialManageActionState,
        form({
          staffId: ID,
          startsAtLocal: "2026-12-22T10:00",
          endsAtLocal: "2026-12-22T12:00",
        }),
      ),
  },
  {
    id: "manage.time_off.delete",
    permission: "manage.time_off.delete",
    area: "manage",
    service: manageService.removeTimeOff,
    call: () => deleteTimeOffAction(initialManageActionState, form({ id: ID })),
  },
  {
    id: "manage.holiday.create",
    permission: "manage.holiday.create",
    area: "manage",
    service: manageService.createHoliday,
    call: () =>
      createHolidayAction(
        initialManageActionState,
        form({ holidayDate: "2026-12-25", name: "Christmas", isClosed: "on" }),
      ),
  },
  {
    id: "manage.holiday.delete",
    permission: "manage.holiday.delete",
    area: "manage",
    service: manageService.removeHoliday,
    call: () => deleteHolidayAction(initialManageActionState, form({ id: ID })),
  },
  {
    id: "manage.coupon.create",
    permission: "manage.coupon.create",
    area: "manage",
    service: manageService.createCoupon,
    call: () =>
      saveCouponAction(
        initialManageActionState,
        form({
          code: "SAVE10",
          discountType: "percent",
          discountValue: "10",
          isActive: "on",
        }),
      ),
  },
  {
    id: "manage.coupon.update",
    permission: "manage.coupon.update",
    area: "manage",
    service: manageService.updateCoupon,
    call: () =>
      saveCouponAction(
        initialManageActionState,
        form({
          id: ID,
          code: "SAVE10",
          discountType: "percent",
          discountValue: "10",
          isActive: "on",
        }),
      ),
  },
  {
    id: "manage.coupon.toggle",
    permission: "manage.coupon.toggle",
    area: "manage",
    service: manageService.setCouponActive,
    call: () => setCouponActiveAction(initialManageActionState, form({ id: ID, isActive: "true" })),
  },
  {
    id: "manage.product.save",
    permission: "manage.product.save",
    area: "manage",
    service: inventory.changeInventory,
    call: () => inventoryAction(initialManageActionState, form({ kind: "product" })),
  },
  {
    id: "manage.stock.move",
    permission: "manage.stock.move",
    area: "manage",
    service: inventory.changeInventory,
    call: () => inventoryAction(initialManageActionState, form({ kind: "movement" })),
  },
  {
    id: "customers.reveal_mobile",
    permission: "customers.reveal_mobile",
    area: "customers",
    service: customersService.revealCustomerMobile,
    call: () => revealCustomerMobileAction(initialCustomerActionState, form({ customerId: ID })),
  },
  {
    id: "customers.edit_note",
    permission: "customers.edit_note",
    area: "customers",
    service: customersService.saveCustomerNotes,
    call: () =>
      saveCustomerNoteAction(initialCustomerActionState, form({ customerId: ID, notes: "Fade" })),
  },
  {
    id: "automations.toggle",
    permission: "automations.toggle",
    area: "automations",
    service: automationsService.setAutomationEnabled,
    call: () =>
      setAutomationEnabledAction(initialAutomationActionState, form({ id: ID, isEnabled: "true" })),
  },
  {
    id: "automations.timing",
    permission: "automations.timing",
    area: "automations",
    service: automationsService.updateAutomationTiming,
    call: () =>
      updateAutomationTimingAction(
        initialAutomationActionState,
        form({ id: ID, offsetMinutes: "-60" }),
      ),
  },
  {
    id: "automations.test_send",
    permission: "automations.test_send",
    area: "automations",
    service: automationsService.sendTestAutomationMessage,
    call: () => sendTestAutomationMessageAction(initialAutomationActionState, form({ ruleId: ID })),
  },
  {
    id: "money.expense_create",
    permission: "money.expense_create",
    area: "money",
    service: moneyService.createExpense,
    call: () =>
      createExpenseAction(
        initialMoneyActionState,
        form({
          spentOn: "2026-12-22",
          category: "Supplies",
          amountRupees: "200",
          note: "",
        }),
      ),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  currentRole = "owner";
  auth.requireAdminArea.mockImplementation(async (area?: AdminArea) => {
    if (area !== undefined && !canAccessArea(currentRole, area)) {
      throw new RedirectError("/admin/denied");
    }

    return ACTOR[currentRole];
  });
  todayService.collectPayment.mockResolvedValue("recorded");
  todayService.changeAppointmentStatus.mockResolvedValue({
    status: "ok",
    data: { appointmentId: ID, outcome: "updated", status: "checked_in" },
  });
  todayService.createPhoneBooking.mockResolvedValue({
    status: "ok",
    data: {
      appointmentId: ID,
      startsAt: "2026-12-22T04:30:00.000Z",
      staffId: OTHER_ID,
      staffName: "Barber A",
      pricePaise: 20000,
      durationMinutes: 30,
      customerName: "Test Customer",
      customerMobile: "+91 ••••• 3210",
    },
  });
  todayService.manageWalkin.mockResolvedValue({
    status: "ok",
    data: { entryId: ID, status: "called", outcome: "updated" },
  });
  for (const fn of Object.values(manageService)) {
    fn.mockResolvedValue({ status: "ok", data: { id: ID } });
  }
  inventory.changeInventory.mockResolvedValue({ code: "saved" });
  manageService.createTimeOff.mockResolvedValue({
    status: "ok",
    data: {
      id: ID,
      automation: { affected: 1, offered: 1, unresolved: 0, ownerAlerts: 0 },
    },
  });
  customersService.revealCustomerMobile.mockResolvedValue({
    status: "ok",
    data: { mobile: "+919876543210" },
  });
  customersService.saveCustomerNotes.mockResolvedValue({
    status: "ok",
    data: { notes: "Fade" },
  });
  automationsService.setAutomationEnabled.mockResolvedValue({
    status: "ok",
    data: { isEnabled: true },
  });
  automationsService.updateAutomationTiming.mockResolvedValue({
    status: "ok",
    data: { code: "a1", timingOffsetMinutes: -60 },
  });
  automationsService.sendTestAutomationMessage.mockResolvedValue({
    status: "ok",
    data: { recipientMasked: "+91 ••••• 3210", channel: "whatsapp", templateCode: "test" },
  });
  moneyService.createExpense.mockResolvedValue({ status: "ok", data: { id: ID } });
});

describe("action permission matrix", () => {
  it("covers every mutating permission that has a server action", () => {
    const covered = new Set(CASES.map((entry) => entry.permission));

    expect(covered.has("money.export")).toBe(false); // a GET route, tested at service level
    expect([...covered].sort()).toEqual(
      [
        "today.appointment_status",
        "today.collect_payment",
        "today.phone_booking",
        "today.walkin_manage",
        "manage.service.create",
        "manage.service.update",
        "manage.service.toggle",
        "manage.staff.update",
        "manage.staff_services.update",
        "manage.working_hours.create",
        "manage.working_hours.toggle",
        "manage.working_hours.delete",
        "manage.time_off.create",
        "manage.time_off.delete",
        "manage.holiday.create",
        "manage.holiday.delete",
        "manage.coupon.create",
        "manage.coupon.update",
        "manage.coupon.toggle",
        "manage.product.save",
        "manage.stock.move",
        "customers.reveal_mobile",
        "customers.edit_note",
        "automations.toggle",
        "automations.timing",
        "automations.test_send",
        "money.expense_create",
      ].sort(),
    );
  });

  for (const entry of CASES) {
    describe(entry.id, () => {
      for (const role of ["owner", "receptionist", "barber"] as const) {
        it(`as ${role}`, async () => {
          currentRole = role;

          // The action guard is the area guard; a narrower capability (for
          // example a receptionist editing a customer note) is decided by the
          // service, which the service-level matrix test covers.
          const allowed = canAccessArea(role, entry.area);
          if (can(role, entry.permission)) {
            expect(allowed).toBe(true);
          }
          entry.service.mockClear();

          if (!allowed) {
            await expect(entry.call()).rejects.toThrow("redirect:");
            expect(auth.requireAdminArea).toHaveBeenCalledWith(entry.area);
            expect(entry.service).not.toHaveBeenCalled();
            return;
          }

          await expect(entry.call()).resolves.toBeDefined();
          expect(entry.service).toHaveBeenCalledTimes(1);
        });
      }
    });
  }
});
