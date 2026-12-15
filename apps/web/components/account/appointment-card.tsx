import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { MyAppointment } from "@/lib/server/me";

const STATUS_KEYS: Record<string, MessageKey> = {
  confirmed: "myBookings.status.confirmed",
  checked_in: "myBookings.status.checkedIn",
  in_service: "myBookings.status.inService",
  completed: "myBookings.status.completed",
  cancelled: "myBookings.status.cancelled",
  no_show: "myBookings.status.noShow",
};

/** Catalogue label for a stored status; unknown statuses stay neutral. */
export function statusLabel(status: string): string {
  const key = STATUS_KEYS[status];

  return key === undefined ? t("myBookings.status.other") : t(key);
}

export interface AppointmentCardProps {
  appointment: MyAppointment;
  timeZone: string;
  /** Upcoming items can be changed; history items offer a rebook instead. */
  upcoming: boolean;
  onReschedule?: () => void;
  onCancel?: () => void;
}

/**
 * One appointment: status, time, services, server price and barber.
 * The manage actions only exist while the booking is upcoming.
 */
export function AppointmentCard({
  appointment,
  timeZone,
  upcoming,
  onReschedule,
  onCancel,
}: AppointmentCardProps) {
  const serviceNames =
    appointment.services.length === 0
      ? t("myBookings.noServices")
      : appointment.services.map((line) => line.name).join(", ");

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge
          variant={upcoming ? "brass" : appointment.status === "cancelled" ? "muted" : "default"}
        >
          {statusLabel(appointment.status)}
        </Badge>
        <p className="text-small font-medium text-foreground">
          {formatDateInZone(appointment.startsAt, timeZone)} ·{" "}
          {formatTimeInZone(appointment.startsAt, timeZone)}
        </p>
      </div>

      <div className="flex flex-col gap-1 text-small">
        <p className="text-foreground">{serviceNames}</p>
        <p className="text-muted-foreground">
          {[
            appointment.staffName,
            `${t("myBookings.duration", { minutes: appointment.durationMinutes })}`,
            formatPaise(appointment.pricePaise),
          ]
            .filter((part) => part !== null && part !== "")
            .join(" · ")}
        </p>
      </div>

      {upcoming ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onReschedule}>
            {t("myBookings.reschedule")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t("myBookings.cancel")}
          </Button>
        </div>
      ) : (
        <div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/book">{t("myBookings.rebook")}</Link>
          </Button>
        </div>
      )}
    </li>
  );
}
