"use client";

import { useEffect, useState } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { accountHeaders } from "@/lib/customer-account";
import { apiGet, apiPost, bearer, isUnauthorized } from "@/lib/api-client";
import {
  addDays,
  formatDateInZone,
  formatTimeInZone,
  nextOpenDate,
  todayKey,
} from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import { shop } from "@/lib/shop";
import type { AvailabilityResponse } from "@/lib/server/availability";
import type { CatalogueService } from "@/lib/server/catalogue";
import type { GuestAppointment as MyAppointment } from "@/lib/guest-bookings";

export interface RescheduleDialogProps {
  appointment: MyAppointment;
  token: string | null;
  username?: string;
  timeZone: string;
  /** Public catalogue for checking that all booked services are still available. */
  services: CatalogueService[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the success banner text after the server moved the booking. */
  onDone: (message: string) => void;
  /** The session expired (401): the page should return to sign-in. */
  onSessionInvalid: () => void;
}

/**
 * Reschedule dialog (docs/UX-JOURNEYS.md §5.3): reuses the availability
 * endpoint for the booking's service and barber, then posts the chosen start
 * to /api/v1/bookings/[id]/reschedule.
 *
 * Missing services get an explicit fallback. Never offer a partial visit.
 */
export function RescheduleDialog(props: RescheduleDialogProps) {
  // Each opening reads a fresh shop date, even after leaving the page open overnight.
  if (!props.open) return null;
  return <RescheduleForm key={props.appointment.id + props.timeZone} {...props} />;
}

function RescheduleForm({
  appointment,
  token,
  username,
  timeZone,
  services,
  open,
  onOpenChange,
  onDone,
  onSessionInvalid,
}: RescheduleDialogProps) {
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const [today] = useState(() => todayKey(timeZone));
  const [date, setDate] = useState(() => nextOpenDate(today, shop.closedWeekday));
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lines = appointment.services;
  const service =
    lines.length &&
    lines.every(
      (line) => line.quantity === 1 && services.some((entry) => entry.id === line.serviceId),
    )
      ? (lines[0]?.serviceId ?? null)
      : null;
  const extra = lines
    .slice(1)
    .map((line) => line.serviceId)
    .join(",");

  useEffect(() => {
    if (!open || !date || service === null) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      service,
      ...(extra ? { extra } : {}),
      date,
      staff: appointment.staffId,
    });

    void apiGet<AvailabilityResponse>(`/api/v1/availability?${params.toString()}`, {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setAvailability(result.data);
        setState("ok");
      } else {
        setAvailability(null);
        setState("error");
      }
    });

    return () => controller.abort();
  }, [open, service, extra, date, appointment.staffId, refreshKey]);

  const slots =
    availability === null
      ? []
      : (availability.barbers.find((barber) => barber.staffId === appointment.staffId)?.slots ??
        availability.anyBarber.map((entry) => entry.startsAt));

  function retryAvailability() {
    setSelected(null);
    setState("loading");
    setRefreshKey((key) => key + 1);
  }

  async function submit() {
    if (selected === null) {
      return;
    }

    setSubmitting(true);
    setError(null);
    const result = await apiPost<{ startsAt: string }>(
      `/api/v1/${token ? "bookings" : "me/appointments"}/${appointment.id}/reschedule`,
      { startsAt: selected, staffId: appointment.staffId },
      { headers: token ? bearer(token) : accountHeaders(username ?? "") },
    );
    setSubmitting(false);

    if (result.ok) {
      onDone(
        t("myBookings.rescheduleDialog.success", {
          date: formatDateInZone(result.data.startsAt, timeZone, language),
          time: formatTimeInZone(result.data.startsAt, timeZone, language),
        }),
      );
      onOpenChange(false);
      return;
    }

    if (isUnauthorized(result)) {
      onSessionInvalid();
      return;
    }

    switch (result.code) {
      case "RESCHEDULE_WINDOW_CLOSED":
      case "BOOKING_NOT_RESCHEDULABLE":
        setError(t("myBookings.rescheduleDialog.errorWindow"));
        break;
      case "SLOT_TAKEN":
        setError(t("myBookings.rescheduleDialog.errorSlotTaken"));
        retryAvailability();
        break;
      default:
        setError(t("myBookings.rescheduleDialog.errorGeneric"));
    }
  }

  const description = `${appointment.services.map((line) => catalogueLabel(line.name)).join(", ")} · ${formatDateInZone(
    appointment.startsAt,
    timeZone,
    language,
  )} · ${formatTimeInZone(appointment.startsAt, timeZone, language)}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("myBookings.rescheduleDialog.title")}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {service === null ? (
          <Alert variant="destructive">
            <AlertTitle>{t("myBookings.rescheduleDialog.errorNoService")}</AlertTitle>
          </Alert>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <label htmlFor="reschedule-date" className="text-label font-medium text-foreground">
                {t("myBookings.rescheduleDialog.dateLabel")}
              </label>
              <Input
                id="reschedule-date"
                type="date"
                value={date}
                min={today === "" ? undefined : today}
                max={today === "" ? undefined : addDays(today, 30)}
                onChange={(event) => {
                  if (event.target.value === date) return;
                  setState(event.target.value ? "loading" : "ok");
                  setAvailability(null);
                  setDate(event.target.value);
                  setSelected(null);
                }}
              />
            </div>

            {error !== null ? (
              <Alert variant="destructive">
                <AlertTitle>{error}</AlertTitle>
              </Alert>
            ) : null}

            <div className="flex flex-col gap-2" aria-busy={state === "loading"}>
              <h3 className="text-label font-medium text-foreground">
                {t("myBookings.rescheduleDialog.slotsLabel")}
              </h3>

              {state === "loading" ? (
                <p role="status" className="text-small text-muted-foreground">
                  {t("myBookings.rescheduleDialog.loading")}
                </p>
              ) : state === "error" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-small text-destructive">
                    {t("myBookings.rescheduleDialog.error")}
                  </p>
                  <Button variant="outline" size="sm" onClick={retryAvailability}>
                    {t("myBookings.rescheduleDialog.retry")}
                  </Button>
                </div>
              ) : slots.length === 0 ? (
                <p className="text-small text-muted-foreground">
                  {t("myBookings.rescheduleDialog.empty")}
                </p>
              ) : (
                <ul className="flex max-h-60 flex-wrap gap-2 overflow-y-auto">
                  {slots.map((slot) => {
                    const time = formatTimeInZone(slot, timeZone, language);

                    return (
                      <li key={slot}>
                        <button
                          type="button"
                          aria-pressed={selected === slot}
                          onClick={() => setSelected(slot)}
                          className={
                            selected === slot
                              ? "min-h-touch rounded-lg border border-ink bg-primary px-3 text-label text-primary-foreground"
                              : "min-h-touch rounded-lg border border-ink bg-background px-3 text-label text-foreground hover:bg-muted"
                          }
                        >
                          {time}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("myBookings.rescheduleDialog.cancel")}
          </Button>
          <Button
            onClick={submit}
            disabled={selected === null || submitting || service === null}
            aria-busy={submitting}
          >
            {submitting ? <Spinner label="" /> : null}
            {submitting
              ? t("myBookings.rescheduleDialog.saving")
              : t("myBookings.rescheduleDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
