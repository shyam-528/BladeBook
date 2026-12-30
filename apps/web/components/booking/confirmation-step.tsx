"use client";

import { useState, type RefObject } from "react";
import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  Check,
  Clock3,
  Copy,
  Hourglass,
  Link2,
  Scissors,
  Store,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { buildCalendarEvent } from "@/lib/automation/calendar";
import { privatePath } from "@/lib/guest-bookings";
import type { BookingDetails } from "@/lib/server/bookings";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";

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
  const [refCopied, setRefCopied] = useState(false);
  const [calendarError, setCalendarError] = useState(false);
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

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(booking.id);
      setRefCopied(true);
    } catch {
      const node = document.getElementById("visit-reference");
      if (node) window.getSelection()?.selectAllChildren(node);
    }
  }

  function addToCalendar() {
    // Use the server's service duration, excluding the chair's cleanup buffer.
    // Both account and guest downloads omit login and private link information.
    const calendar = buildCalendarEvent({
      uid: booking.id + "@bladebook",
      startsAt: booking.startsAt,
      durationMinutes: booking.durationMinutes,
      summary:
        shop.name + " · " + booking.services.map((line) => catalogueLabel(line.name)).join(", "),
      location: shop.name + ", " + shop.address,
      now: new Date(),
    });
    if (!calendar) {
      setCalendarError(true);
      return;
    }
    try {
      const link = document.createElement("a");
      const url = URL.createObjectURL(
        new Blob([calendar], { type: "text/calendar;charset=utf-8" }),
      );
      link.href = url;
      link.download = "HoneyGlow-" + booking.id.slice(0, 8) + ".ics";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setCalendarError(false);
    } catch {
      setCalendarError(true);
    }
  }

  return (
    <section className="visit-confirmed">
      <header className="visit-success">
        <div className="visit-stamp" aria-hidden="true">
          <span>
            <Check size={27} strokeWidth={2.4} />
          </span>
        </div>
        <h2 ref={headingRef} tabIndex={-1}>
          {t("booking.done.heading")}
        </h2>
        <p>{t("booking.done.intro")}</p>
      </header>
      <dl className="visit-facts">
        <div>
          <dt>
            <CalendarDays aria-hidden />
            {t("booking.time.dateLabel")}
          </dt>
          <dd>{formatDateInZone(booking.startsAt, timeZone, language)}</dd>
        </div>
        <div>
          <dt>
            <Clock3 aria-hidden />
            {t("booking.done.timeLabel")}
          </dt>
          <dd>
            <time dateTime={booking.startsAt}>
              {formatTimeInZone(booking.startsAt, timeZone, language)}
            </time>
          </dd>
        </div>
        <div>
          <dt>
            <UserRound aria-hidden />
            {t("booking.time.barberLabel")}
          </dt>
          <dd>{booking.staffName ?? t("booking.time.anyBarber")}</dd>
        </div>
        <div>
          <dt>
            <Hourglass aria-hidden />
            {t("booking.done.durationLabel")}
          </dt>
          <dd>{t("booking.done.duration", { minutes: booking.durationMinutes })}</dd>
        </div>
      </dl>
      <section aria-labelledby="confirmed-services" className="visit-services">
        <h3 id="confirmed-services">{t("booking.done.servicesHeading")}</h3>
        <ul>
          {booking.services.map((line, index) => (
            <li key={index}>
              <span>
                <Scissors size={17} aria-hidden />
                {catalogueLabel(line.name)}
                {line.quantity > 1 ? " ×" + line.quantity : ""}
              </span>
              <span>{formatPaise(line.pricePaise * line.quantity)}</span>
            </li>
          ))}
        </ul>
        {booking.discountPaise > 0 && (
          <p className="visit-discount">
            <span>
              {booking.couponCode === null
                ? t("booking.done.discountFallback")
                : t("booking.done.discount", { code: booking.couponCode })}
            </span>
            <span>−{formatPaise(booking.discountPaise)}</span>
          </p>
        )}
        <div className="visit-total">
          <div>
            <strong>{t("booking.done.total")}</strong>
            <span>
              <Store size={15} aria-hidden />
              {t("booking.done.payAtShop")}
            </span>
          </div>
          <strong>{formatPaise(booking.pricePaise)}</strong>
        </div>
      </section>
      <div className="visit-reference">
        <div>
          <span>{t(refCopied ? "booking.done.copiedRef" : "booking.done.referenceLabel")}</span>
          <p className="font-mono" id="visit-reference">
            {booking.id}
          </p>
        </div>
        <button type="button" onClick={copyReference} aria-label={t("booking.done.copyRef")}>
          {refCopied ? <Check size={18} /> : <Copy size={17} />}
        </button>
        <span role="status" className="sr-only">
          {refCopied ? t("booking.done.copiedRef") : ""}
        </span>
      </div>
      <div className="visit-actions">
        <Button asChild>
          <a href={path ?? "/my-bookings"}>
            {t("booking.done.manage")}
            <ArrowRight aria-hidden />
          </a>
        </Button>
        <Button variant="outline" onClick={addToCalendar}>
          <CalendarPlus aria-hidden />
          {t("booking.done.calendar")}
        </Button>
      </div>
      {calendarError && (
        <p role="alert" className="text-small text-destructive">
          {t("booking.done.calendarError")}
        </p>
      )}
      <div className="visit-note">
        {!booking.savedToAccount && consent.bookingMessages && <p>{t("booking.done.updatesOn")}</p>}
        <p>{t(booking.savedToAccount ? "account.saved" : "booking.done.saveNote")}</p>
        {path && (
          <Button variant="ghost" onClick={copyLink} aria-live="polite">
            <Link2 aria-hidden />
            {t(copy === "copied" ? "booking.done.copied" : "booking.done.copyLink")}
          </Button>
        )}
        {copy === "manual" && path && (
          <input
            className="w-full rounded-md border p-3"
            aria-label={t("booking.done.copyLink")}
            value={window.location.origin + path}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        )}
      </div>
      <div className="visit-more">
        <button type="button" onClick={onBookAnother}>
          {t("booking.done.bookAnother")}
        </button>
        <Link href="/">{t("booking.done.home")}</Link>
      </div>
    </section>
  );
}
