import { describe, expect, it } from "vitest";

import { decideAdminAccess, type AdminAuthState, type AdminStaffIdentity } from "./access";

const owner: AdminStaffIdentity = {
  staffId: "d0000000-0000-4000-8000-000000000001",
  displayName: "Demo Owner",
  role: "owner",
  email: "demo.owner@example.test",
};
const receptionist: AdminStaffIdentity = {
  ...owner,
  staffId: "d0000000-0000-4000-8000-000000000002",
  displayName: "Demo Receptionist",
  role: "receptionist",
};
const barber: AdminStaffIdentity = {
  ...owner,
  staffId: "d0000000-0000-4000-8000-000000000003",
  displayName: "Demo Barber A",
  role: "barber",
};

function staff(identity: AdminStaffIdentity): AdminAuthState {
  return { status: "staff", staff: identity };
}

describe("decideAdminAccess", () => {
  it("redirects a request without a session to login", () => {
    expect(decideAdminAccess({ status: "signed-out" }, "today")).toEqual({
      action: "redirect",
      to: "/admin/login",
      reason: "signed-out",
    });
  });

  it("redirects to login when auth is unavailable, never granting access", () => {
    expect(decideAdminAccess({ status: "unavailable" }, "today")).toEqual({
      action: "redirect",
      to: "/admin/login",
      reason: "unavailable",
    });
  });

  it("rejects an authenticated user who is not staff", () => {
    expect(decideAdminAccess({ status: "not-staff", email: "someone@example.test" })).toEqual({
      action: "redirect",
      to: "/admin/denied",
      reason: "not-staff",
    });
  });

  it("allows any staff role into the shell", () => {
    for (const identity of [owner, receptionist, barber]) {
      expect(decideAdminAccess(staff(identity))).toEqual({ action: "allow", staff: identity });
    }
  });

  it("enforces the role matrix per area", () => {
    expect(decideAdminAccess(staff(owner), "audit").action).toBe("allow");
    expect(decideAdminAccess(staff(receptionist), "today").action).toBe("allow");
    expect(decideAdminAccess(staff(receptionist), "money").action).toBe("allow");
    expect(decideAdminAccess(staff(receptionist), "manage").action).toBe("redirect");
    expect(decideAdminAccess(staff(receptionist), "audit").action).toBe("redirect");
    expect(decideAdminAccess(staff(barber), "today").action).toBe("allow");
    expect(decideAdminAccess(staff(barber), "customers").action).toBe("redirect");
    expect(decideAdminAccess(staff(barber), "money").action).toBe("redirect");
  });
});
