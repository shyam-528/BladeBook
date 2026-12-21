import type { MessageKey } from "@/lib/messages";
import type { AdminArea, StaffRole } from "@/lib/admin/roles";

/** Message keys for dashboard areas and roles, shared by nav, pages and denied. */
export const AREA_LABEL_KEYS: Record<AdminArea, MessageKey> = {
  today: "admin.nav.today",
  manage: "admin.nav.manage",
  customers: "admin.nav.customers",
  automations: "admin.nav.automations",
  money: "admin.nav.money",
  insights: "admin.nav.insights",
  settings: "admin.nav.settings",
  audit: "admin.nav.audit",
};

export const ROLE_LABEL_KEYS: Record<StaffRole, MessageKey> = {
  owner: "admin.roles.owner",
  receptionist: "admin.roles.receptionist",
  barber: "admin.roles.barber",
};
