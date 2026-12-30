"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import { t as english, type MessageKey } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { GuestAppointment as MyAppointment } from "@/lib/guest-bookings";

const STATUS_KEYS: Record<string, MessageKey> = {
  confirmed: "myBookings.status.confirmed",
  checked_in: "myBookings.status.checkedIn",
  in_service: "myBookings.status.inService",
  completed: "myBookings.status.completed",
  cancelled: "myBookings.status.cancelled",
  no_show: "myBookings.status.noShow",
};

/** Catalogue label for a stored status; unknown statuses stay neutral. */
export function statusLabel(status: string, t: typeof english = english): string {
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
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  // Carry only public choices. A repeat has its own time, quote and consent.
  const repeat = new URLSearchParams({ repeat: "1" });
  if (
    appointment.services.length &&
    appointment.services.every((line) => line.serviceId && line.quantity === 1)
  ) {
    for (const line of appointment.services) repeat.append("service", line.serviceId);
    repeat.set("staff", appointment.staffId);
  }
  const serviceNames =
    appointment.services.length === 0
      ? t("myBookings.noServices")
      : appointment.services.map((line) => catalogueLabel(line.name)).join(", ");

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge
          variant={upcoming ? "brass" : appointment.status === "cancelled" ? "muted" : "default"}
        >
          {statusLabel(appointment.status, t)}
        </Badge>
        <p className="text-small font-medium text-foreground">
          {formatDateInZone(appointment.startsAt, timeZone, language)} ·{" "}
          {formatTimeInZone(appointment.startsAt, timeZone, language)}
        </p>
      </div>

      <div className="flex flex-col gap-1 text-small">
        <p className="text-foreground">{serviceNames}</p>
        <p className="text-muted-foreground">
          {[appointment.staffName, formatPaise(appointment.pricePaise)]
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
            <Link href={"/book?" + repeat}>{t("myBookings.rebook")}</Link>
          </Button>
        </div>
      )}
    </li>
  );
}
