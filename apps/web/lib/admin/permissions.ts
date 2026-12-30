import type { AdminArea, StaffRole } from "./roles";

/**
 * The one authoritative admin permission matrix (docs/SPEC.md §2 rule 8, §10;
 * docs/UX-JOURNEYS.md §6.0).
 *
 * Every admin area and every capability the Phase 6 screens enforce has one
 * row here. Guards elsewhere in the app must delegate to `can()` instead of
 * repeating a role list, so a permission cannot drift between the page, the
 * server action, the service and the navigation.
 *
 * The database still enforces the same rules again with row-level security;
 * this matrix decides in the application and is the single source the
 * permission test suite iterates.
 *
 * Pure data and functions: no database, network or framework imports.
 */

export interface PermissionRule {
  /** The admin area the capability belongs to. */
  readonly area: AdminArea;
  /** View powers open a screen; mutate powers change data. */
  readonly kind: "view" | "mutate";
  /** Roles allowed by the matrix. */
  readonly roles: readonly StaffRole[];
  /**
   * A further limit the caller must apply after the role check. `own-staff`
   * means a barber may act only on their own chair or entries; the owner and
   * receptionist have no such limit.
   */
  readonly scope?: "own-staff";
  /** Short English label for the matrix table and test names (not UI copy). */
  readonly label: string;
}

const OWNER = ["owner"] as const;
const OWNER_DESK = ["owner", "receptionist"] as const;
const ALL = ["owner", "receptionist", "barber"] as const;

const RULES = {
  // -- Today ---------------------------------------------------------------
  "today.view": {
    area: "today",
    kind: "view",
    roles: ALL,
    label: "Open Today",
  },
  "today.view_all_barbers": {
    area: "today",
    kind: "view",
    roles: OWNER_DESK,
    label: "See every barber's column",
  },
  "today.appointment_status": {
    area: "today",
    kind: "mutate",
    roles: ALL,
    scope: "own-staff",
    label: "Check in, start, complete or no-show an appointment",
  },
  "today.collect_payment": {
    area: "today",
    kind: "mutate",
    roles: ALL,
    scope: "own-staff",
    label: "Record cash or UPI for a visit",
  },
  "today.appointment_change": {
    area: "today",
    kind: "mutate",
    roles: OWNER_DESK,
    label: "Reschedule or cancel a confirmed booking",
  },
  "today.phone_booking": {
    area: "today",
    kind: "mutate",
    roles: OWNER_DESK,
    label: "Create a phone booking",
  },
  "today.walkin_manage": {
    area: "today",
    kind: "mutate",
    roles: OWNER_DESK,
    label: "Manage the walk-in queue",
  },

  // -- Manage --------------------------------------------------------------
  "manage.view": {
    area: "manage",
    kind: "view",
    roles: OWNER,
    label: "Open Manage",
  },
  "manage.service.create": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Create a service",
  },
  "manage.service.update": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Edit a service",
  },
  "manage.service.toggle": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Activate or deactivate a service",
  },
  "manage.staff.update": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Edit staff details",
  },
  "manage.staff_services.update": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Set which services a barber performs",
  },
  "manage.working_hours.create": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Add working hours",
  },
  "manage.working_hours.toggle": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Activate or deactivate working hours",
  },
  "manage.working_hours.delete": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Delete working hours",
  },
  "manage.time_off.create": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Add time off",
  },
  "manage.time_off.delete": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Delete time off",
  },
  "manage.holiday.create": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Add a holiday",
  },
  "manage.holiday.delete": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Delete a holiday",
  },
  "manage.coupon.create": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Create a coupon",
  },
  "manage.coupon.update": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Edit a coupon",
  },
  "manage.coupon.toggle": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Activate or deactivate a coupon",
  },

  "manage.product.save": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Create or edit products",
  },
  "manage.stock.move": {
    area: "manage",
    kind: "mutate",
    roles: OWNER,
    label: "Record stock movements",
  },

  // -- Customers -----------------------------------------------------------
  "customers.view": {
    area: "customers",
    kind: "view",
    roles: OWNER_DESK,
    label: "Browse customers",
  },
  "customers.reveal_mobile": {
    area: "customers",
    kind: "mutate",
    roles: OWNER_DESK,
    label: "Reveal a customer's full mobile (audited)",
  },
  "customers.edit_note": {
    area: "customers",
    kind: "mutate",
    roles: OWNER,
    label: "Edit a customer's style note",
  },

  // -- Automations ---------------------------------------------------------
  "automations.view": {
    area: "automations",
    kind: "view",
    roles: OWNER,
    label: "Open Automations",
  },
  "automations.toggle": {
    area: "automations",
    kind: "mutate",
    roles: OWNER,
    label: "Switch an automation on or off",
  },
  "automations.timing": {
    area: "automations",
    kind: "mutate",
    roles: OWNER,
    label: "Edit automation timing",
  },
  "automations.test_send": {
    area: "automations",
    kind: "mutate",
    roles: OWNER,
    label: "Send a test message",
  },

  // -- Money ---------------------------------------------------------------
  "money.view": {
    area: "money",
    kind: "view",
    roles: OWNER_DESK,
    label: "Open Money (payments, refunds, cash-up, export)",
  },
  "money.expenses_view": {
    area: "money",
    kind: "view",
    roles: OWNER,
    label: "See expenses",
  },
  "money.expense_create": {
    area: "money",
    kind: "mutate",
    roles: OWNER,
    label: "Record an expense",
  },
  "money.commission_view": {
    area: "money",
    kind: "view",
    roles: OWNER,
    label: "See commission",
  },
  "money.export": {
    area: "money",
    kind: "mutate",
    roles: OWNER_DESK,
    label: "Export money as CSV (audited)",
  },

  // -- Insights, settings, audit ------------------------------------------
  "insights.view": {
    area: "insights",
    kind: "view",
    roles: OWNER,
    label: "Open Insights",
  },
  "settings.view": {
    area: "settings",
    kind: "view",
    roles: OWNER,
    label: "Open Settings",
  },
  "audit.view": {
    area: "audit",
    kind: "view",
    roles: OWNER,
    label: "Open the audit log",
  },
} as const satisfies Record<string, PermissionRule>;

export type AdminPermission = keyof typeof RULES;

/** The matrix widened to one rule type, so every lookup narrows cleanly. */
export const PERMISSION_RULES: Record<AdminPermission, PermissionRule> = RULES;

export const ADMIN_PERMISSIONS = Object.keys(PERMISSION_RULES) as AdminPermission[];

/** The view permission that opens each area, used by the area guard. */
export const AREA_VIEW_PERMISSION: Record<AdminArea, AdminPermission> = {
  today: "today.view",
  manage: "manage.view",
  customers: "customers.view",
  automations: "automations.view",
  money: "money.view",
  insights: "insights.view",
  settings: "settings.view",
  audit: "audit.view",
};

export function isAdminPermission(value: unknown): value is AdminPermission {
  return typeof value === "string" && Object.hasOwn(PERMISSION_RULES, value);
}

/**
 * The permission decision for one role. This is the function every guard
 * delegates to; a role outside the three known roles is never allowed.
 */
export function can(role: StaffRole, permission: AdminPermission): boolean {
  return PERMISSION_RULES[permission].roles.includes(role);
}

/** Every permission a role holds, in matrix order. */
export function permissionsForRole(role: StaffRole): AdminPermission[] {
  return ADMIN_PERMISSIONS.filter((permission) => can(role, permission));
}

/** The area a permission belongs to. */
export function areaOfPermission(permission: AdminPermission): AdminArea {
  return PERMISSION_RULES[permission].area;
}

/** Whether the permission carries the own-staff scope for a barber. */
export function hasOwnStaffScope(permission: AdminPermission): boolean {
  return PERMISSION_RULES[permission].scope === "own-staff";
}
