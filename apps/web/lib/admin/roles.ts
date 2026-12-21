/**
 * Admin role matrix (docs/SPEC.md §10, docs/UX-JOURNEYS.md §6.0).
 *
 * Pure data and functions: no database, network or framework imports, so the
 * matrix is testable and can be used by the server guard, the navigation and
 * the route tests alike.
 *
 * Hiding a navigation item is never the security boundary: every admin page
 * calls the server guard, which resolves the role from the database.
 */

export const STAFF_ROLES = ["owner", "receptionist", "barber"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

/** Dashboard areas, in navigation order. */
export const ADMIN_AREAS = [
  "today",
  "manage",
  "customers",
  "automations",
  "money",
  "insights",
  "settings",
  "audit",
] as const;

export type AdminArea = (typeof ADMIN_AREAS)[number];

/**
 * Which roles may open each area at all.
 *
 * - owner: every area.
 * - receptionist: the front desk - today (bookings, queue, walk-ins),
 *   customers (limited) and money (payments only).
 * - barber: today only, and there only for their own schedule and status.
 *
 * Finer capabilities inside an area (for example "payments only" for the
 * receptionist on /admin/money) are enforced by the area's own screens in the
 * later Phase 6 tasks; this matrix decides area access.
 */
const AREA_ACCESS: Record<AdminArea, readonly StaffRole[]> = {
  today: ["owner", "receptionist", "barber"],
  manage: ["owner"],
  customers: ["owner", "receptionist"],
  automations: ["owner"],
  money: ["owner", "receptionist"],
  insights: ["owner"],
  settings: ["owner"],
  audit: ["owner"],
};

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function isAdminArea(value: unknown): value is AdminArea {
  return typeof value === "string" && (ADMIN_AREAS as readonly string[]).includes(value);
}

/** Whether a role may open an area. */
export function canAccessArea(role: StaffRole, area: AdminArea): boolean {
  return AREA_ACCESS[area].includes(role);
}

/** The areas a role may see in navigation, in dashboard order. */
export function navAreasForRole(role: StaffRole): AdminArea[] {
  return ADMIN_AREAS.filter((area) => canAccessArea(role, area));
}

/** URL of an area: Today is the dashboard index. */
export function areaPath(area: AdminArea): string {
  return area === "today" ? "/admin" : `/admin/${area}`;
}

/** Whether a pathname belongs to an area (Today only matches the index). */
export function isAreaActive(area: AdminArea, pathname: string): boolean {
  const path = areaPath(area);

  return area === "today"
    ? pathname === path
    : pathname === path || pathname.startsWith(`${path}/`);
}
