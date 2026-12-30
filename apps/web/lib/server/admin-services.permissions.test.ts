import { beforeEach, describe, expect, it, vi } from "vitest";

import { can, type AdminPermission } from "@/lib/admin/permissions";
import type { StaffRole } from "@/lib/admin/roles";
import { changeInventory } from "./admin-inventory";

/**
 * Service-level half of the permission matrix.
 *
 * Each case calls the real service with the actor for one role. Data access is
 * auto-mocked to fail, so an allowed role ends in a handled error state and a
 * denied role must stop at FORBIDDEN before touching anything. A thrown error
 * for an allowed role is tolerated (the mocked dependency graph is not a real
 * database); a FORBIDDEN result for an allowed role never is.
 */

const harness = vi.hoisted(() => {
  const created: ReturnType<typeof vi.fn>[] = [];

  function autoMock(actual: Record<string, unknown>) {
    const cache = new Map<PropertyKey, unknown>();

    return new Proxy(actual, {
      get(target, property, receiver) {
        if (cache.has(property)) {
          return cache.get(property);
        }

        const value = Reflect.get(target, property, receiver);

        if (typeof value !== "function") {
          return value;
        }

        const mock = vi.fn().mockResolvedValue({ status: "error" });
        created.push(mock);
        cache.set(property, mock);

        return mock;
      },
    });
  }

  function reset() {
    for (const mock of created) {
      mock.mockReset();
      mock.mockResolvedValue({ status: "error" });
    }
  }

  return { autoMock, reset };
});

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => null }));

vi.mock("@/lib/data/admin-today", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-today")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/booking", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/booking")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-manage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-manage")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-customers")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-automations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-automations")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-money", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-money")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-insights", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-insights")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-audit")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/data/admin-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/admin-settings")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/server/holds", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/holds")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/server/booking-automation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/booking-automation")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/server/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/queue")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/server/catalogue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/catalogue")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});
vi.mock("@/lib/server/automation-scan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/automation-scan")>();
  return harness.autoMock(actual as unknown as Record<string, unknown>);
});

import { parseAuditFilters } from "@/lib/admin/audit";
import { changeBookingAtDesk } from "./bookings";
import type { AdminStaffIdentity } from "@/lib/admin/access";

import {
  changeAppointmentStatus,
  collectPayment,
  createPhoneBooking,
  loadTodayBoard,
  manageWalkin,
} from "./admin-today";
import {
  createCoupon,
  createHoliday,
  createService,
  createTimeOff,
  createWorkingHours,
  loadManageCoupons,
  removeHoliday,
  removeTimeOff,
  removeWorkingHours,
  setCouponActive,
  setServiceActive,
  setStaffServices,
  setWorkingHoursActive,
  updateCoupon,
  updateService,
  updateStaff,
} from "./admin-manage";
import {
  loadCustomerDetail,
  loadCustomersList,
  revealCustomerMobile,
  saveCustomerNotes,
} from "./admin-customers";
import {
  loadAutomations,
  sendTestAutomationMessage,
  setAutomationEnabled,
  updateAutomationTiming,
} from "./admin-automations";
import {
  createExpense,
  exportMoneyCsv,
  loadCommission,
  loadExpenses,
  loadMoneyDay,
} from "./admin-money";
import { loadInsights } from "./admin-insights";
import { loadAuditPage } from "./admin-audit";
import { loadShopSettings } from "./admin-settings";

const UUID = "11111111-1111-4111-8111-111111111111";

const ACTORS: Record<StaffRole, AdminStaffIdentity> = {
  owner: { staffId: "staff-owner", displayName: "Demo Owner", role: "owner", email: null },
  receptionist: {
    staffId: "staff-desk",
    displayName: "Demo Receptionist",
    role: "receptionist",
    email: null,
  },
  barber: { staffId: "staff-barber", displayName: "Demo Barber", role: "barber", email: null },
};

interface ServiceCase {
  permission: AdminPermission;
  call: (role: StaffRole) => Promise<unknown>;
}

const CASES: ServiceCase[] = [
  // Today
  {
    permission: "today.collect_payment",
    call: (role) =>
      collectPayment(ACTORS[role], { appointmentId: UUID, method: "cash", expectedPaise: 20000 }),
  },
  { permission: "today.view", call: (role) => loadTodayBoard(ACTORS[role]) },
  {
    permission: "today.appointment_change",
    call: (role) =>
      changeBookingAtDesk(
        ACTORS[role],
        { id: UUID, staffId: UUID, expectedStart: "2030-01-02T05:00:00Z" },
        { kind: "cancel" },
      ),
  },
  {
    permission: "today.appointment_status",
    call: (role) =>
      changeAppointmentStatus(ACTORS[role], { appointmentId: UUID, action: "check_in" }),
  },
  {
    permission: "today.phone_booking",
    call: (role) => createPhoneBooking(ACTORS[role], {} as never),
  },
  {
    permission: "today.walkin_manage",
    call: (role) => manageWalkin(ACTORS[role], {} as never),
  },

  // Manage
  { permission: "manage.view", call: (role) => loadManageCoupons(ACTORS[role]) },
  { permission: "manage.service.create", call: (role) => createService(ACTORS[role], {} as never) },
  {
    permission: "manage.service.update",
    call: (role) => updateService(ACTORS[role], {} as never),
  },
  {
    permission: "manage.service.toggle",
    call: (role) => setServiceActive(ACTORS[role], {} as never),
  },
  { permission: "manage.staff.update", call: (role) => updateStaff(ACTORS[role], {} as never) },
  {
    permission: "manage.staff_services.update",
    call: (role) => setStaffServices(ACTORS[role], {} as never),
  },
  {
    permission: "manage.working_hours.create",
    call: (role) => createWorkingHours(ACTORS[role], {} as never),
  },
  {
    permission: "manage.working_hours.toggle",
    call: (role) => setWorkingHoursActive(ACTORS[role], {} as never),
  },
  {
    permission: "manage.working_hours.delete",
    call: (role) => removeWorkingHours(ACTORS[role], {} as never),
  },
  {
    permission: "manage.time_off.create",
    call: (role) => createTimeOff(ACTORS[role], {} as never, new Date("2026-12-22T00:00:00Z")),
  },
  {
    permission: "manage.time_off.delete",
    call: (role) => removeTimeOff(ACTORS[role], {} as never),
  },
  {
    permission: "manage.holiday.create",
    call: (role) => createHoliday(ACTORS[role], {} as never),
  },
  {
    permission: "manage.holiday.delete",
    call: (role) => removeHoliday(ACTORS[role], {} as never),
  },
  { permission: "manage.coupon.create", call: (role) => createCoupon(ACTORS[role], {} as never) },
  { permission: "manage.coupon.update", call: (role) => updateCoupon(ACTORS[role], {} as never) },
  {
    permission: "manage.coupon.toggle",
    call: (role) => setCouponActive(ACTORS[role], {} as never),
  },

  {
    permission: "manage.product.save",
    call: (role) => changeInventory(ACTORS[role], "product", {}),
  },
  {
    permission: "manage.stock.move",
    call: (role) => changeInventory(ACTORS[role], "movement", {}),
  },
  // Customers
  {
    permission: "customers.view",
    call: (role) => loadCustomersList(ACTORS[role], {} as never),
  },
  { permission: "customers.view", call: (role) => loadCustomerDetail(ACTORS[role], "not-a-uuid") },
  {
    permission: "customers.reveal_mobile",
    call: (role) => revealCustomerMobile(ACTORS[role], "not-a-uuid"),
  },
  {
    permission: "customers.edit_note",
    call: (role) => saveCustomerNotes(ACTORS[role], {} as never),
  },

  // Automations
  { permission: "automations.view", call: (role) => loadAutomations(ACTORS[role]) },
  {
    permission: "automations.toggle",
    call: (role) => setAutomationEnabled(ACTORS[role], {} as never),
  },
  {
    permission: "automations.timing",
    call: (role) => updateAutomationTiming(ACTORS[role], {} as never),
  },
  {
    permission: "automations.test_send",
    call: (role) => sendTestAutomationMessage(ACTORS[role], {} as never),
  },

  // Money
  { permission: "money.view", call: (role) => loadMoneyDay(ACTORS[role], "2026-12-22") },
  { permission: "money.expenses_view", call: (role) => loadExpenses(ACTORS[role], "2026-12-22") },
  { permission: "money.expense_create", call: (role) => createExpense(ACTORS[role], {} as never) },
  {
    permission: "money.commission_view",
    call: (role) => loadCommission(ACTORS[role], "2026-12-01", "2026-12-22"),
  },
  {
    permission: "money.export",
    call: (role) => exportMoneyCsv(ACTORS[role], "2026-12-01", "2026-12-22"),
  },

  // Insights, audit, settings
  {
    permission: "insights.view",
    call: (role) => loadInsights(ACTORS[role], "2026-12-01", "2026-12-22"),
  },
  {
    permission: "audit.view",
    call: (role) => loadAuditPage(ACTORS[role], parseAuditFilters({})),
  },
  { permission: "settings.view", call: (role) => loadShopSettings(ACTORS[role]) },
];

function errorCode(result: unknown): string {
  if (typeof result !== "object" || result === null || !("status" in result)) {
    return "none";
  }

  const typed = result as { status: string; error?: { code?: string } };

  return typed.status === "error" ? (typed.error?.code ?? "unknown") : "ok";
}

async function run(call: () => Promise<unknown>): Promise<{ outcome: string } | unknown> {
  return call().then(
    (result) => ({ outcome: errorCode(result) }),
    () => ({ outcome: "threw" }),
  );
}

beforeEach(() => {
  harness.reset();
});

describe("service permission matrix", () => {
  it("covers every permission in the matrix", () => {
    expect([...new Set(CASES.map((entry) => entry.permission))].sort()).toEqual(
      [
        "today.view",
        "today.appointment_status",
        "today.collect_payment",
        "today.appointment_change",
        "today.phone_booking",
        "today.walkin_manage",
        "manage.view",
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
        "customers.view",
        "customers.reveal_mobile",
        "customers.edit_note",
        "automations.view",
        "automations.toggle",
        "automations.timing",
        "automations.test_send",
        "money.view",
        "money.expenses_view",
        "money.expense_create",
        "money.commission_view",
        "money.export",
        "insights.view",
        "audit.view",
        "settings.view",
      ].sort(),
    );
  });

  for (const entry of CASES) {
    describe(entry.permission, () => {
      for (const role of ["owner", "receptionist", "barber"] as const) {
        it(`as ${role}`, async () => {
          const result = await run(() => entry.call(role));
          const outcome = (result as { outcome: string }).outcome;

          if (!can(role, entry.permission)) {
            expect(outcome, `${role} must be denied by ${entry.permission}`).toBe("FORBIDDEN");
            return;
          }

          expect(outcome, `${role} must not be denied by ${entry.permission}`).not.toBe(
            "FORBIDDEN",
          );
        });
      }
    });
  }
});
