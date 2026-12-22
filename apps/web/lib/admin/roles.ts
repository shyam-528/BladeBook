/**
 * Admin role matrix (docs/SPEC.md §10, docs/UX-JOURNEYS.md §6.0).
 *
 * Pure data and functions: no database, network or framework imports, so the
 * matrix is testable and can be used by the server guard, the navigation and
 * the route tests alike.
 *
 * Hiding a navigation item is never the security boundary: every admin page
 * calls the server guard, which resolves the role from the database.
 *
 * The per-area and per-capability role lists live in ./permissions.ts; this
 * module keeps the area vocabulary and the navigation helpers.
 */

import { AREA_VIEW_PERMISSION, can } from "./permissions";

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

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function isAdminArea(value: unknown): value is AdminArea {
  return typeof value === "string" && (ADMIN_AREAS as readonly string[]).includes(value);
}

/** Whether a role may open an area. The role lists live in ./permissions.ts. */
export function canAccessArea(role: StaffRole, area: AdminArea): boolean {
  return can(role, AREA_VIEW_PERMISSION[area]);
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
