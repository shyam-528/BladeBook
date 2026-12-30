import { describe, expect, it } from "vitest";

import {
  ADMIN_PERMISSIONS,
  AREA_VIEW_PERMISSION,
  PERMISSION_RULES,
  can,
  hasOwnStaffScope,
  isAdminPermission,
  permissionsForRole,
  type AdminPermission,
} from "./permissions";
import { ADMIN_AREAS, STAFF_ROLES, canAccessArea, navAreasForRole, type StaffRole } from "./roles";

/**
 * The independent expectation of the matrix, written out cell by cell from
 * docs/SPEC.md §10 and docs/UX-JOURNEYS.md §6.0. The implementation reads its
 * own table; this test fails if any cell drifts from the documented rule.
 */
const EXPECTED: Record<AdminPermission, readonly StaffRole[]> = {
  "today.view": ["owner", "receptionist", "barber"],
  "today.view_all_barbers": ["owner", "receptionist"],
  "today.collect_payment": ["owner", "receptionist", "barber"],
  "today.appointment_status": ["owner", "receptionist", "barber"],
  "today.appointment_change": ["owner", "receptionist"],
  "today.phone_booking": ["owner", "receptionist"],
  "today.walkin_manage": ["owner", "receptionist"],

  "manage.view": ["owner"],
  "manage.service.create": ["owner"],
  "manage.service.update": ["owner"],
  "manage.service.toggle": ["owner"],
  "manage.staff.update": ["owner"],
  "manage.staff_services.update": ["owner"],
  "manage.working_hours.create": ["owner"],
  "manage.working_hours.toggle": ["owner"],
  "manage.working_hours.delete": ["owner"],
  "manage.time_off.create": ["owner"],
  "manage.time_off.delete": ["owner"],
  "manage.holiday.create": ["owner"],
  "manage.holiday.delete": ["owner"],
  "manage.coupon.create": ["owner"],
  "manage.coupon.update": ["owner"],
  "manage.coupon.toggle": ["owner"],
  "manage.product.save": ["owner"],
  "manage.stock.move": ["owner"],

  "customers.view": ["owner", "receptionist"],
  "customers.reveal_mobile": ["owner", "receptionist"],
  "customers.edit_note": ["owner"],

  "automations.view": ["owner"],
  "automations.toggle": ["owner"],
  "automations.timing": ["owner"],
  "automations.test_send": ["owner"],

  "money.view": ["owner", "receptionist"],
  "money.expenses_view": ["owner"],
  "money.expense_create": ["owner"],
  "money.commission_view": ["owner"],
  "money.export": ["owner", "receptionist"],

  "insights.view": ["owner"],
  "settings.view": ["owner"],
  "audit.view": ["owner"],
};

describe("permission matrix", () => {
  it("expects every exported permission and nothing else", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...ADMIN_PERMISSIONS].sort());
  });

  for (const permission of ADMIN_PERMISSIONS) {
    it(`matches the documented rule for ${permission}`, () => {
      const rule = PERMISSION_RULES[permission];

      expect(rule.label.length).toBeGreaterThan(0);
      expect(rule.roles).toEqual(EXPECTED[permission]);
      // No duplicate role and no unknown role in a row.
      expect(new Set(rule.roles).size).toBe(rule.roles.length);
      expect(rule.roles.every((role) => (STAFF_ROLES as readonly string[]).includes(role))).toBe(
        true,
      );

      for (const role of STAFF_ROLES) {
        expect(can(role, permission), `${role} × ${permission}`).toBe(
          EXPECTED[permission].includes(role),
        );
      }
    });
  }

  it("only gives a barber the own-staff scope, on Today's progress and receipt actions", () => {
    const scoped = ADMIN_PERMISSIONS.filter(hasOwnStaffScope);

    expect(scoped).toEqual(["today.appointment_status", "today.collect_payment"]);
    expect(PERMISSION_RULES["today.appointment_status"].roles).toContain("barber");
  });
});

describe("area access derives from the matrix", () => {
  it("has one view permission per area, belonging to that area", () => {
    expect(Object.keys(AREA_VIEW_PERMISSION).sort()).toEqual([...ADMIN_AREAS].sort());

    for (const area of ADMIN_AREAS) {
      const permission = AREA_VIEW_PERMISSION[area];

      expect(isAdminPermission(permission)).toBe(true);
      expect(PERMISSION_RULES[permission].area).toBe(area);
      expect(PERMISSION_RULES[permission].kind).toBe("view");
    }
  });

  for (const area of ADMIN_AREAS) {
    it(`matches the matrix for every role on ${area}`, () => {
      for (const role of STAFF_ROLES) {
        expect(canAccessArea(role, area), `${role} × ${area}`).toBe(
          can(role, AREA_VIEW_PERMISSION[area]),
        );
      }
    });
  }

  it("never grants a mutation without access to its area", () => {
    for (const permission of ADMIN_PERMISSIONS) {
      const rule = PERMISSION_RULES[permission];

      if (rule.kind !== "mutate") {
        continue;
      }

      for (const role of rule.roles) {
        expect(canAccessArea(role, rule.area), `${role} × ${permission}`).toBe(true);
      }
    }
  });

  it("lists navigation from the same view permissions", () => {
    for (const role of STAFF_ROLES) {
      expect(navAreasForRole(role)).toEqual(
        ADMIN_AREAS.filter((area) => can(role, AREA_VIEW_PERMISSION[area])),
      );
    }
  });
});

describe("permissionsForRole", () => {
  it("returns every allowed permission in matrix order", () => {
    for (const role of STAFF_ROLES) {
      expect(permissionsForRole(role)).toEqual(
        ADMIN_PERMISSIONS.filter((permission) => can(role, permission)),
      );
    }
  });

  it("gives the owner everything and the barber only Today's basics", () => {
    expect(permissionsForRole("owner")).toEqual(ADMIN_PERMISSIONS);
    expect(permissionsForRole("barber")).toEqual([
      "today.view",
      "today.appointment_status",
      "today.collect_payment",
    ]);
  });
});
