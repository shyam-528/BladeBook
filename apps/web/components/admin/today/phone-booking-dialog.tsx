"use client";

import { useActionState, useEffect, useState } from "react";

import { phoneBookingAction } from "@/app/admin/today-actions";
import { initialTodayActionState } from "@/app/admin/today-action-state";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { formatPaise } from "@/lib/money";
import { t } from "@/lib/messages";
import type { TodayBarberOption, TodayBookingOption } from "@/lib/server/admin-today";

import { ActionFeedback } from "./today-ui";

const fieldClass =
  "min-h-touch w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * A v4 UUID for one submission. crypto.randomUUID needs a secure context;
 * getRandomValues is available everywhere, so an insecure dev origin still
 * produces a key the server accepts.
 */
function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20,
  )}-${hex.slice(20)}`;
}

/**
 * Desk booking for an identified customer (phone or in person), with no OTP:
 * the staff member read the mobile back to the customer. The server recomputes
 * the price, duration and availability from the database and the exclusion
 * constraint still rejects a double booking.
 */
export function PhoneBookingDialog({
  services,
  barbers,
  dateKey,
  catalogueAvailable,
}: {
  services: TodayBookingOption[];
  barbers: TodayBarberOption[];
  dateKey: string;
  catalogueAvailable: boolean;
}) {
  const [state, formAction, pending] = useActionState(phoneBookingAction, initialTodayActionState);
  const [serviceId, setServiceId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [consent, setConsent] = useState(false);
  // One key per submission: a retry of this form (double click, resubmitted
  // action) sends the same key and the server returns the first booking. A
  // success starts a new key so the next booking is not mistaken for a retry.
  const [idempotencyKey, setIdempotencyKey] = useState("");

  useEffect(() => {
    if (state.outcome === "success") {
      setIdempotencyKey(newIdempotencyKey());
    }
  }, [state]);

  const usable = catalogueAvailable && services.length > 0;
  const qualifiedBarbers =
    serviceId === "" ? barbers : barbers.filter((barber) => barber.serviceIds.includes(serviceId));

  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) {
          setIdempotencyKey(newIdempotencyKey());
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="primary">{t("admin.today.phone.open")}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("admin.today.phone.title")}</DialogTitle>
          <DialogDescription>{t("admin.today.phone.description")}</DialogDescription>
        </DialogHeader>

        {!usable ? (
          <Alert variant="destructive">
            <AlertTitle>{t("admin.today.phone.catalogueError")}</AlertTitle>
          </Alert>
        ) : null}

        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-name">{t("admin.today.phone.nameLabel")}</Label>
            <Input
              id="phone-name"
              name="fullName"
              type="text"
              autoComplete="name"
              maxLength={120}
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-mobile">{t("admin.today.phone.mobileLabel")}</Label>
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="text-body text-muted-foreground">
                +91
              </span>
              <Input
                id="phone-mobile"
                name="mobile"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={10}
                pattern="[0-9]{10}"
                placeholder={t("admin.today.phone.mobilePlaceholder")}
                required
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-service">{t("admin.today.phone.serviceLabel")}</Label>
            <select
              id="phone-service"
              name="serviceId"
              required
              value={serviceId}
              onChange={(event) => {
                setServiceId(event.target.value);
                // A barber who does not perform the new service must not stay
                // selected; the server would reject it anyway.
                setStaffId("");
              }}
              className={fieldClass}
            >
              <option value="">{t("admin.today.phone.servicePlaceholder")}</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {t("admin.today.phone.serviceOption", {
                    service: service.name,
                    price: formatPaise(service.pricePaise),
                    minutes: service.durationMinutes,
                  })}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-barber">{t("admin.today.phone.barberLabel")}</Label>
            <select
              id="phone-barber"
              name="staffId"
              className={fieldClass}
              value={staffId}
              onChange={(event) => setStaffId(event.target.value)}
            >
              <option value="">{t("admin.today.phone.anyBarber")}</option>
              {qualifiedBarbers.map((barber) => (
                <option key={barber.id} value={barber.id}>
                  {barber.displayName}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone-date">{t("admin.today.phone.dateLabel")}</Label>
              <Input id="phone-date" name="date" type="date" defaultValue={dateKey} required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone-time">{t("admin.today.phone.timeLabel")}</Label>
              <Input id="phone-time" name="time" type="time" required />
            </div>
          </div>

          <CheckboxField
            id="phone-consent"
            name="consentBookingMessages"
            label={t("admin.today.phone.consentLabel")}
            hint={t("admin.today.phone.consentHint")}
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />

          <p className="text-small text-muted-foreground">{t("admin.today.phone.paymentNote")}</p>

          <ActionFeedback state={state} />

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="submit" size="lg" disabled={pending || !usable}>
              {pending ? <Spinner label="" /> : null}
              {pending ? t("admin.today.phone.submitting") : t("admin.today.phone.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
