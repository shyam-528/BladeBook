import { describe, expect, it } from "vitest";

import {
  ADMIN_AREAS,
  STAFF_ROLES,
  areaPath,
  canAccessArea,
  isAdminArea,
  isAreaActive,
  isStaffRole,
  navAreasForRole,
  type AdminArea,
} from "./roles";

describe("admin role matrix", () => {
  // docs/UX-JOURNEYS.md §6.0 capability table, area by area.
  const expected: Record<AdminArea, string[]> = {
    today: ["owner", "receptionist", "barber"],
    manage: ["owner"],
    customers: ["owner", "receptionist"],
    automations: ["owner"],
    money: ["owner", "receptionist"],
    insights: ["owner"],
    settings: ["owner"],
    audit: ["owner"],
  };

  it("covers every area", () => {
    expect(Object.keys(expected).sort()).toEqual([...ADMIN_AREAS].sort());
  });

  for (const area of ADMIN_AREAS) {
    it(`matches the capability table for ${area}`, () => {
      for (const role of STAFF_ROLES) {
        expect(canAccessArea(role, area), `${role} on ${area}`).toBe(expected[area].includes(role));
      }
    });
  }

  it("gives the owner every area in navigation", () => {
    expect(navAreasForRole("owner")).toEqual([...ADMIN_AREAS]);
  });

  it("gives the receptionist only bookings/queue, customers and payments", () => {
    expect(navAreasForRole("receptionist")).toEqual(["today", "customers", "money"]);
  });

  it("gives the barber only their own schedule", () => {
    expect(navAreasForRole("barber")).toEqual(["today"]);
  });
});

describe("admin area helpers", () => {
  it("maps Today to the dashboard index", () => {
    expect(areaPath("today")).toBe("/admin");
    expect(areaPath("money")).toBe("/admin/money");
  });

  it("marks an area active only on its own path", () => {
    expect(isAreaActive("today", "/admin")).toBe(true);
    expect(isAreaActive("today", "/admin/manage")).toBe(false);
    expect(isAreaActive("manage", "/admin/manage")).toBe(true);
    expect(isAreaActive("manage", "/admin/manage/services")).toBe(true);
    expect(isAreaActive("money", "/admin/manage")).toBe(false);
  });

  it("validates role and area values from the database", () => {
    expect(isStaffRole("owner")).toBe(true);
    expect(isStaffRole("manager")).toBe(false);
    expect(isStaffRole(null)).toBe(false);
    expect(isAdminArea("audit")).toBe(true);
    expect(isAdminArea("payroll")).toBe(false);
  });
});
