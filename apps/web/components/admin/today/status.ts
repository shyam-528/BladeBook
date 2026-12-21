import {
  Ban,
  Check,
  Circle,
  CircleCheck,
  Clock,
  Play,
  Scissors,
  UserX,
  type LucideIcon,
} from "lucide-react";

import type { AppointmentStatus, WalkinStatus } from "@/lib/admin/today";
import type { MessageKey } from "@/lib/messages";

/**
 * Status presentation: always a text label plus an icon, never colour alone
 * (docs/UX-JOURNEYS.md §1.7, §7.1). The badge variant only reinforces it.
 */

export type StatusBadgeVariant = "default" | "brass" | "ink" | "oxblood" | "outline" | "muted";

export interface StatusPresentation {
  labelKey: MessageKey;
  variant: StatusBadgeVariant;
  icon: LucideIcon;
}

export const APPOINTMENT_STATUS: Record<AppointmentStatus, StatusPresentation> = {
  held: { labelKey: "admin.today.status.held", variant: "outline", icon: Clock },
  confirmed: { labelKey: "admin.today.status.confirmed", variant: "brass", icon: Circle },
  checked_in: { labelKey: "admin.today.status.checked_in", variant: "outline", icon: Check },
  in_service: { labelKey: "admin.today.status.in_service", variant: "ink", icon: Scissors },
  completed: { labelKey: "admin.today.status.completed", variant: "muted", icon: CircleCheck },
  expired: { labelKey: "admin.today.status.expired", variant: "muted", icon: Clock },
  cancelled: { labelKey: "admin.today.status.cancelled", variant: "muted", icon: Ban },
  no_show: { labelKey: "admin.today.status.no_show", variant: "oxblood", icon: UserX },
};

export const WALKIN_STATUS: Record<WalkinStatus, StatusPresentation> = {
  waiting: { labelKey: "admin.today.queueStatus.waiting", variant: "brass", icon: Clock },
  called: { labelKey: "admin.today.queueStatus.called", variant: "outline", icon: Play },
  in_service: { labelKey: "admin.today.queueStatus.in_service", variant: "ink", icon: Scissors },
  completed: { labelKey: "admin.today.queueStatus.completed", variant: "muted", icon: CircleCheck },
  cancelled: { labelKey: "admin.today.queueStatus.cancelled", variant: "muted", icon: Ban },
  no_show: { labelKey: "admin.today.queueStatus.no_show", variant: "oxblood", icon: UserX },
};

const UNKNOWN: StatusPresentation = {
  labelKey: "admin.today.status.other",
  variant: "default",
  icon: Circle,
};

export function appointmentStatusPresentation(status: string): StatusPresentation {
  return (APPOINTMENT_STATUS as Record<string, StatusPresentation | undefined>)[status] ?? UNKNOWN;
}

export function walkinStatusPresentation(status: WalkinStatus): StatusPresentation {
  return WALKIN_STATUS[status];
}
