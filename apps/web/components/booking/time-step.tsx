"use client";

import { useRef, type RefObject } from "react";
import { ArrowLeft, Check, ChevronLeft, ChevronRight } from "lucide-react";

import { HoldCountdown } from "@/components/booking/hold-countdown";
import { RetryCountdown } from "./retry-countdown";
import { StickyBar } from "@/components/booking/sticky-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import type { AvailabilityResponse } from "@/lib/server/availability";
import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { HoldResponse } from "@/lib/server/holds";
import {
  addDays,
  formatDateKey,
  formatTimeInZone,
  nextOpenDate,
  partOfDay,
  weekdayOf,
  type PartOfDay,
} from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT, useShopText } from "@/lib/messages/customer";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";
import { cn } from "@/lib/utils";

export interface TimeStepProps {
  service: CatalogueService;
  staff: StaffMember[];
  timeZone: string;
  /** null means "any available": the server assigns the barber. */
  staffId: string | null;
  onStaffChange: (staffId: string | null) => void;
  /** YYYY-MM-DD in the shop zone. */
  date: string;
  /** The next 30 days, today first. */
  dates: string[];
  onDateChange: (date: string) => void;
  availability: AvailabilityResponse | null;
  availabilityState: "loading" | "ok" | "error";
  onRetry: () => void;
  hold: HoldResponse | null;
  retryAt: number | null;
  holdExpired: boolean;
  onHoldExpire: () => void;
  pendingSlot: string | null;
  /** Already resolved message, or null. */
  slotError: string | null;
  onSelectSlot: (startsAt: string) => void;
  onPickAgain: () => void;
  onContinue: () => void;
  onBack: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

const PART_ORDER: PartOfDay[] = ["morning", "afternoon", "evening"];

const PART_KEYS = {
  morning: "booking.time.morning",
  afternoon: "booking.time.afternoon",
  evening: "booking.time.evening",
} as const;

/** Groups server slot instants into presentation buckets, keeping their order. */
export function groupSlots(
  slots: readonly string[],
  timeZone: string,
): { part: PartOfDay; slots: string[] }[] {
  const groups = new Map<PartOfDay, string[]>();

  for (const slot of slots) {
    const part = partOfDay(slot, timeZone);
    const group = groups.get(part) ?? [];
    group.push(slot);
    groups.set(part, group);
  }

  return PART_ORDER.flatMap((part) => {
    const group = groups.get(part);

    return group === undefined ? [] : [{ part, slots: group }];
  });
}

function isClosedDate(date: string): boolean {
  return shop.closedWeekday !== null && weekdayOf(date) === shop.closedWeekday;
}

export function TimeStep({
  service,
  staff,
  timeZone,
  staffId,
  onStaffChange,
  date,
  dates,
  onDateChange,
  availability,
  availabilityState,
  onRetry,
  hold,
  retryAt,
  holdExpired,
  onHoldExpire,
  pendingSlot,
  slotError,
  onSelectSlot,
  onPickAgain,
  onContinue,
  onBack,
  headingRef,
}: TimeStepProps) {
  const language = useLanguage();
  const t = useT();
  const dateStrip = useRef<HTMLDivElement>(null);
  function scrollDates(direction: number) {
    const strip = dateStrip.current;
    if (strip) strip.scrollBy({ left: direction * (strip.clientWidth - 28) });
  }
  const catalogueLabel = useCatalogueLabel();
  const facts = useShopText();
  const qualified = staff.filter((member) => member.serviceIds.includes(service.id));
  const slots =
    availability === null
      ? []
      : staffId === null
        ? availability.anyBarber.map((entry) => entry.startsAt)
        : (availability.barbers.find((entry) => entry.staffId === staffId)?.slots ?? []);
  const groups = groupSlots([...new Set(slots)].sort(), timeZone);
  const closedDay = isClosedDate(date);
  const nextDay =
    dates.find((candidate) => candidate > date && !isClosedDate(candidate)) ??
    nextOpenDate(addDays(date, 1), shop.closedWeekday);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Button variant="ghost" size="sm" className="-ml-4 w-fit" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          {t("booking.steps.back")}
        </Button>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-heading text-h1 text-foreground sm:text-display"
        >
          {t("booking.time.heading")}
        </h2>
        <p className="text-small text-muted-foreground">{catalogueLabel(service.name)}</p>
        {availabilityState === "ok" && availability && (
          <p className="text-small font-medium tabular-nums">
            {t("services.priceDuration", {
              price: formatPaise(availability.service.pricePaise),
              minutes: availability.service.durationMinutes,
            })}
          </p>
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-label font-medium text-foreground">
          {t("booking.time.barberLabel")}
        </legend>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={staffId === null}
            onClick={() => onStaffChange(null)}
            className={cn(
              "min-h-touch rounded-lg border px-4 text-label",
              staffId === null
                ? "border-ink bg-secondary text-secondary-foreground"
                : "border-ink bg-background text-foreground hover:bg-muted",
            )}
          >
            {t("booking.time.anyBarber")}
          </button>
          {qualified.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={staffId === member.id}
              onClick={() => onStaffChange(member.id)}
              className={cn(
                "min-h-touch rounded-lg border px-4 text-label",
                staffId === member.id
                  ? "border-ink bg-secondary text-secondary-foreground"
                  : "border-ink bg-background text-foreground hover:bg-muted",
              )}
            >
              {member.displayName}
            </button>
          ))}
        </div>
        <p className="text-small text-muted-foreground">{t("booking.time.anyBarberNote")}</p>
      </fieldset>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <p id="date-label" className="text-label font-medium text-foreground">
            {t("booking.time.dateLabel")}
          </p>
          <div className="visit-date-controls">
            <button
              type="button"
              onClick={() => scrollDates(-1)}
              aria-label={t("booking.time.earlierDates")}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={() => scrollDates(1)}
              aria-label={t("booking.time.laterDates")}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <div
          ref={dateStrip}
          role="group"
          aria-labelledby="date-label"
          aria-label={t("booking.time.dateStripLabel")}
          className="flex gap-2 overflow-x-auto px-1 pt-1 pb-2"
        >
          {dates.map((candidate) => {
            const closed = isClosedDate(candidate);
            const selected = candidate === date;

            return (
              <button
                key={candidate}
                type="button"
                disabled={closed}
                aria-current={selected ? "date" : undefined}
                aria-label={
                  closed
                    ? `${formatDateKey(candidate, language)}, ${t("booking.time.closed")}`
                    : formatDateKey(candidate, language)
                }
                onClick={() => onDateChange(candidate)}
                className={cn(
                  "flex min-h-touch shrink-0 flex-col items-center justify-center rounded-lg border px-3 py-1 text-small",
                  selected
                    ? "border-ink bg-secondary text-secondary-foreground"
                    : "border-ink bg-background text-foreground hover:bg-muted",
                  closed && "cursor-not-allowed border-border text-muted-foreground opacity-60",
                )}
              >
                <span>{formatDateKey(candidate, language)}</span>
                <span className="text-caption">
                  {closed
                    ? t("booking.time.closed")
                    : candidate === dates[0]
                      ? t("booking.time.today")
                      : ""}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3" aria-busy={availabilityState === "loading"}>
        <h3 className="text-label font-medium text-foreground">{t("booking.time.slotsLabel")}</h3>

        {availabilityState === "loading" ? (
          <>
            <p role="status" className="text-small text-muted-foreground">
              {t("booking.time.loading")}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <Skeleton key={row} className="h-touch rounded-lg" />
              ))}
            </div>
          </>
        ) : availabilityState === "error" ? (
          <ErrorState
            title={t("booking.time.errorTitle")}
            description={t("booking.time.errorDescription")}
            action={
              <Button variant="outline" size="sm" onClick={onRetry}>
                {t("booking.time.retry")}
              </Button>
            }
          />
        ) : groups.length === 0 ? (
          <EmptyState
            title={
              closedDay
                ? t("booking.time.closedTitle", { day: facts.closedDay })
                : t("booking.time.emptyTitle")
            }
            description={
              closedDay ? t("booking.time.closedDescription") : t("booking.time.emptyDescription")
            }
            action={
              <Button variant="outline" size="sm" onClick={() => onDateChange(nextDay)}>
                {formatDateKey(nextDay, language)}
              </Button>
            }
          />
        ) : (
          groups.map((group) => (
            <div key={group.part} className="flex flex-col gap-2">
              <h4 className="text-small font-medium text-muted-foreground">
                {t(PART_KEYS[group.part])}
              </h4>
              <ul className="flex flex-wrap gap-2">
                {group.slots.map((slot) => {
                  const selected = hold !== null && hold.startsAt === slot;
                  const pending = pendingSlot === slot;
                  const time = formatTimeInZone(slot, timeZone, language);

                  return (
                    <li key={slot}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        aria-label={
                          pending
                            ? t("booking.time.slotPending", { time })
                            : selected
                              ? t("booking.time.slotSelected", { time })
                              : t("booking.time.slotAvailable", { time })
                        }
                        disabled={pendingSlot !== null || retryAt !== null}
                        onClick={() => onSelectSlot(slot)}
                        className={cn(
                          "flex min-h-touch min-w-18 items-center justify-center gap-1 rounded-lg border px-3 text-label tabular-nums",
                          selected
                            ? "border-ink bg-primary text-primary-foreground"
                            : "border-ink bg-background text-foreground hover:bg-muted",
                          pending && "opacity-70",
                          retryAt !== null && "cursor-not-allowed opacity-60",
                        )}
                      >
                        {pending ? <Spinner label="" /> : null}
                        {selected ? <Check aria-hidden="true" className="size-4" /> : null}
                        {time}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>

      {slotError !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{slotError}</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
              {t("booking.time.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {holdExpired ? (
        <Alert variant="destructive">
          <AlertTitle>{t("booking.time.holdExpiredTitle")}</AlertTitle>
          <AlertDescription>
            <p>{t("booking.time.holdExpiredDescription")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={onPickAgain}>
              {t("booking.time.pickAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <StickyBar>
        {retryAt !== null && <RetryCountdown retryAt={retryAt} />}
        {hold !== null && !holdExpired ? (
          <HoldCountdown
            key={hold.expiresAt}
            expiresAt={hold.expiresAt}
            timeZone={timeZone}
            onExpire={onHoldExpire}
          />
        ) : retryAt === null ? (
          <p className="text-small text-muted-foreground">{t("booking.time.continueHint")}</p>
        ) : null}
        <Button
          className="mt-2 w-full"
          onClick={onContinue}
          disabled={hold === null || holdExpired || retryAt !== null}
        >
          {t("common.continue")}
        </Button>
      </StickyBar>
    </section>
  );
}
