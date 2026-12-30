"use client";

import { useState } from "react";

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
import { Spinner } from "@/components/ui/spinner";
import { accountHeaders } from "@/lib/customer-account";
import { apiPost, bearer, isUnauthorized } from "@/lib/api-client";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import type { GuestAppointment as MyAppointment } from "@/lib/guest-bookings";

export interface CancelDialogProps {
  appointment: MyAppointment;
  token: string | null;
  username?: string;
  timeZone: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the banner text after the server cancelled the booking. */
  onDone: (message: string) => void;
  onSessionInvalid: () => void;
}

interface CancelResponse {
  id: string;
  status: "cancelled";
  startsAt: string;
  late: boolean;
  freeCancellationUntil: string;
}

/**
 * Cancel confirmation (docs/UX-JOURNEYS.md §5.3). The destructive action is
 * not the default focus and uses Oxblood with Cream text. The refund line is
 * intentionally about the shop's rule, not a computed amount: refunds are
 * decided on the server (Phase 4).
 */
export function CancelDialog({
  appointment,
  token,
  username,
  timeZone,
  open,
  onOpenChange,
  onDone,
  onSessionInvalid,
}: CancelDialogProps) {
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setSubmitting(true);
    setError(null);
    const result = await apiPost<CancelResponse>(
      `/api/v1/${token ? "bookings" : "me/appointments"}/${appointment.id}/cancel`,
      {},
      { headers: token ? bearer(token) : accountHeaders(username ?? "") },
    );
    setSubmitting(false);

    if (result.ok) {
      onDone(
        result.data.late
          ? t("myBookings.cancelDialog.lateSuccess")
          : t("myBookings.cancelDialog.success"),
      );
      onOpenChange(false);
      return;
    }

    if (isUnauthorized(result)) {
      onSessionInvalid();
      return;
    }

    if (result.code === "CANCEL_WINDOW_CLOSED" || result.code === "BOOKING_NOT_CANCELLABLE") {
      setError(t("myBookings.cancelDialog.errorWindow"));
    } else {
      setError(t("myBookings.cancelDialog.errorGeneric"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("myBookings.cancelDialog.title")}</DialogTitle>
          <DialogDescription>
            {`${appointment.services.map((line) => catalogueLabel(line.name)).join(", ")} · ${formatDateInZone(
              appointment.startsAt,
              timeZone,
              language,
            )} · ${formatTimeInZone(appointment.startsAt, timeZone, language)}`}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2 text-small">
          <p>{t("myBookings.cancelDialog.policy")}</p>
          <p className="text-muted-foreground">{t("myBookings.cancelDialog.refundNote")}</p>
        </div>

        {error !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("myBookings.cancelDialog.keep")}
          </Button>
          <Button
            variant="destructive"
            onClick={cancel}
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting ? <Spinner label="" /> : null}
            {submitting
              ? t("myBookings.cancelDialog.cancelling")
              : t("myBookings.cancelDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
