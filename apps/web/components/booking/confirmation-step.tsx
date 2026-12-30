"use client";

import { privatePath } from "@/lib/guest-bookings";
import { useState, type RefObject } from "react";
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { BookingDetails } from "@/lib/server/bookings";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import { formatPaise } from "@/lib/money";

export interface ConfirmationStepProps {
  booking: BookingDetails;
  timeZone: string;
  consent: { bookingMessages: boolean; marketingMessages: boolean };
  onBookAnother: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

export function ConfirmationStep({
  booking,
  timeZone,
  consent,
  onBookAnother,
  headingRef,
}: ConfirmationStepProps) {
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const path = booking.manageToken
    ? privatePath({ id: booking.id, token: booking.manageToken })
    : null;

  async function copyLink() {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(window.location.origin + path);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <CheckCircle2 aria-hidden="true" className="size-10 text-foreground" />
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-heading text-h1 text-foreground sm:text-display"
        >
          {t("booking.done.heading")}
        </h2>
        <p className="text-body text-muted-foreground">{t("booking.done.intro")}</p>
      </div>

      <dl className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3 text-small">
        <div className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground">{t("booking.done.referenceLabel")}</dt>
          <dd className="break-all font-mono text-caption">{booking.id}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">
            {formatDateInZone(booking.startsAt, timeZone, language)}
          </dt>
          <dd>{formatTimeInZone(booking.startsAt, timeZone, language)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">
            {booking.staffName === null
              ? t("booking.done.barberFallback")
              : t("booking.done.barberNamed", { barber: booking.staffName })}
          </dt>
          <dd>{t("booking.done.duration", { minutes: booking.durationMinutes })}</dd>
        </div>
      </dl>

      <section aria-labelledby="confirmed-services" className="flex flex-col gap-2">
        <h3 id="confirmed-services" className="font-heading text-h3 text-foreground">
          {t("booking.done.servicesHeading")}
        </h3>
        <ul className="flex flex-col gap-1 text-small">
          {booking.services.map((line, index) => (
            <li
              key={`${catalogueLabel(line.name)}-${index}`}
              className="flex justify-between gap-4"
            >
              <span>
                {catalogueLabel(line.name)}
                {line.quantity > 1 ? ` ×${line.quantity}` : ""}
              </span>
              <span className="tabular-nums">{formatPaise(line.pricePaise * line.quantity)}</span>
            </li>
          ))}
        </ul>
        {booking.discountPaise > 0 ? (
          <p className="flex justify-between gap-4 text-small text-oxblood">
            <span>
              {booking.couponCode === null
                ? t("booking.done.discountFallback")
                : t("booking.done.discount", { code: booking.couponCode })}
            </span>
            <span className="tabular-nums">-{formatPaise(booking.discountPaise)}</span>
          </p>
        ) : null}
        <p className="flex justify-between gap-4 border-t border-border pt-2 text-label font-medium">
          <span>{t("booking.done.total")}</span>
          <span className="tabular-nums">{formatPaise(booking.pricePaise)}</span>
        </p>
        <p className="text-small text-muted-foreground">{t("booking.done.payAtShop")}</p>
      </section>

      <div className="flex flex-col gap-1 text-small">
        {!booking.savedToAccount && (
          <p>
            {consent.bookingMessages ? t("booking.done.updatesOn") : t("booking.done.updatesOff")}
          </p>
        )}
        <p className="text-muted-foreground">
          {t(booking.savedToAccount ? "account.saved" : "booking.done.saveNote")}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href={path ?? "/my-bookings"}>{t("booking.done.manage")}</a>
        </Button>
        {path ? (
          <Button variant="outline" onClick={copyLink} aria-live="polite">
            {t(copy === "copied" ? "booking.done.copied" : "booking.done.copyLink")}
          </Button>
        ) : null}
        {copy === "manual" && path ? (
          <input
            className="w-full rounded-md border p-3"
            aria-label={t("booking.done.copyLink")}
            value={window.location.origin + path}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        ) : null}
        <Button variant="outline" onClick={onBookAnother}>
          {t("booking.done.bookAnother")}
        </Button>
        <Button asChild variant="ghost">
          <Link href="/">{t("booking.done.home")}</Link>
        </Button>
      </div>
    </section>
  );
}
