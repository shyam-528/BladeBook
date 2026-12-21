import type { StaffRole } from "@/lib/admin/roles";
import { t } from "@/lib/messages";

/** Human label for a staff role, from the message catalogue. */
export function roleLabel(role: StaffRole): string {
  switch (role) {
    case "owner":
      return t("admin.roles.owner");
    case "receptionist":
      return t("admin.roles.receptionist");
    case "barber":
      return t("admin.roles.barber");
  }
}
