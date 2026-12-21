import { canAccessArea, type AdminArea, type StaffRole } from "./roles";

/**
 * Pure access decisions for the admin dashboard. The server guard resolves the
 * facts (verified Supabase claims, then the staff row) and this module decides
 * what to do with them, so every branch is unit testable without a database.
 */

export interface AdminStaffIdentity {
  staffId: string;
  displayName: string;
  role: StaffRole;
  /** Email from the verified auth claims, for the header and the denied page. */
  email: string | null;
}

export type AdminAuthState =
  | { status: "signed-out" }
  /** Auth or database not configured/reachable: never treated as signed in. */
  | { status: "unavailable" }
  /** Authenticated with Supabase Auth, but not linked to an active staff row. */
  | { status: "not-staff"; email: string | null }
  | { status: "staff"; staff: AdminStaffIdentity };

export type AdminAccessDecision =
  | { action: "allow"; staff: AdminStaffIdentity }
  | {
      action: "redirect";
      to: "/admin/login" | "/admin/denied";
      reason: "signed-out" | "unavailable" | "not-staff" | "role";
    };

/**
 * Decide whether the request may render an admin area.
 *
 * `area` is omitted for the shell itself (any staff role may see the shell,
 * filtered to its own navigation). A role that cannot open the area is sent to
 * the denied page, which explains the role in text rather than hiding a button.
 */
export function decideAdminAccess(state: AdminAuthState, area?: AdminArea): AdminAccessDecision {
  switch (state.status) {
    case "signed-out":
      return { action: "redirect", to: "/admin/login", reason: "signed-out" };
    case "unavailable":
      return { action: "redirect", to: "/admin/login", reason: "unavailable" };
    case "not-staff":
      return { action: "redirect", to: "/admin/denied", reason: "not-staff" };
    case "staff":
      if (area !== undefined && !canAccessArea(state.staff.role, area)) {
        return { action: "redirect", to: "/admin/denied", reason: "role" };
      }

      return { action: "allow", staff: state.staff };
  }
}
