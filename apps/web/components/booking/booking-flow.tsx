"use client";
import type { MessageKey } from "@/lib/messages";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import { ServiceIcon } from "@/components/services/service-item";
import { ConfirmationStep } from "@/components/booking/confirmation-step";
import { ConfirmStep } from "@/components/booking/confirm-step";
import { StepIndicator, type BookingStep } from "@/components/booking/step-indicator";
import { StickyBar } from "@/components/booking/sticky-bar";
import { TimeStep } from "@/components/booking/time-step";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { rememberBooking } from "@/lib/guest-bookings";
import { apiDelete, apiGet, apiPost, bearer } from "@/lib/api-client";
import { useOpening, OpeningText } from "./next-opening";
import { BOOKING_DAYS, MAX_SERVICES } from "@/lib/booking-options";
import { addDays, localDateKey, nextOpenDate } from "@/lib/datetime";
import { useCatalogueLabel, useT } from "@/lib/messages/customer";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";
import { cn } from "@/lib/utils";
import type { AvailabilityResponse } from "@/lib/server/availability";
import type { BookingDetails } from "@/lib/server/bookings";
import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { HoldResponse } from "@/lib/server/holds";

/** The date strip covers the book-ahead window, today first (SPEC §6: 30 days). */
export { BOOKING_DAYS };

const INITIAL_SERVICE_COUNT = 4;

export interface BookingFlowProps {
  services: CatalogueService[];
  staff: StaffMember[];
  timeZone: string;
  /** Today in the shop zone, decided on the server for a stable first render. */
  today: string;
  preselectedServices?: string[];
  preferredStaffId?: string;
  preferredDate?: string;
  repeat?: boolean;
  /** The catalogue read failed: show an error state, not an empty menu. */
  catalogueError?: boolean;
}

/**
 * Customer booking flow (docs/UX-JOURNEYS.md §4): service → barber and time
 * (with a server hold) → contact details, summary and consent → confirmation.
 *
 * Prices, durations, availability and the assigned barber all come from the
 * API; this component only collects choices and displays server answers
 * (docs/SPEC.md §2 rule 2). The hold countdown is display only - the server
 * rejects anything after expiry.
 */
export function BookingFlow({
  services,
  staff,
  timeZone,
  today,
  preselectedServices = [],
  preferredStaffId,
  preferredDate,
  repeat = false,
  catalogueError = false,
}: BookingFlowProps) {
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const initial = services.filter(
    (service) =>
      preselectedServices.includes(service.id) || preselectedServices.includes(service.slug),
  );
  const missing =
    initial.length !== preselectedServices.length ||
    initial.length > MAX_SERVICES ||
    (repeat && !initial.length);
  const [ids, setIds] = useState<string[]>(() =>
    missing ? [] : initial.map((service) => service.id),
  );
  const [staffId, setStaffId] = useState<string | null>(
    () =>
      staff.find(
        (member) =>
          !missing &&
          member.id === preferredStaffId &&
          initial.every((service) => member.serviceIds.includes(service.id)),
      )?.id ?? null,
  );
  // A homepage preview is only a shortcut to the calendar. Read slots again
  // for that day and leave the chair unreserved until the customer selects one.
  const dates = useMemo(
    () => Array.from({ length: BOOKING_DAYS }, (_, index) => addDays(today, index)),
    [today],
  );
  const shortcut =
    preferredDate &&
    dates.includes(preferredDate) &&
    !repeat &&
    !catalogueError &&
    !missing &&
    initial.length === 1 &&
    (!preferredStaffId || staffId === preferredStaffId);
  const [step, setStep] = useState<BookingStep>(shortcut ? 2 : 1);
  const [showAllServices, setShowAllServices] = useState(false);
  const [edited, setEdited] = useState(false);
  const serviceId = ids[0] ?? null;
  const extra = ids.slice(1).join(",");
  const opening = useOpening(step === 1 ? ids : [], staffId);
  const [date, setDate] = useState(() =>
    shortcut && preferredDate ? preferredDate : nextOpenDate(today, shop.closedWeekday),
  );
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [availabilityState, setAvailabilityState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  // Creating a hold and confirming a visit share the same server limit.
  const [retryAt, setRetryAt] = useState<number | null>(null);

  const startRetryTimer = useCallback((details: unknown): boolean => {
    if (!details || typeof details !== "object" || !("retryAfterSeconds" in details)) return false;
    const seconds = details.retryAfterSeconds;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > 3601)
      return false;
    setRetryAt(Date.now() + seconds * 1000);
    return true;
  }, []);

  useEffect(() => {
    if (retryAt === null) return;
    const timer = window.setTimeout(
      () => {
        setRetryAt(null);
        // Refresh openings, but never reserve or confirm a slot automatically.
        setRefreshKey((key) => key + 1);
      },
      Math.max(0, retryAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [retryAt]);

  const [hold, setHold] = useState<HoldResponse | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);
  const [pendingSlot, setPendingSlot] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<MessageKey | null>(null);
  const [confirmation, setConfirmation] = useState<BookingDetails | null>(null);
  const [confirmationConsent, setConfirmationConsent] = useState({
    bookingMessages: false,
    marketingMessages: false,
  });

  const serviceList = useRef<HTMLFieldSetElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef<BookingStep>(step);

  const primary = services.find((service) => service.id === serviceId);
  const selection = services.filter((service) => ids.includes(service.id));
  // Keep direct links and repeat bookings visible even when the menu is folded.
  const suggestions = services
    .filter((service) => !ids.includes(service.id))
    .slice(0, Math.max(0, INITIAL_SERVICE_COUNT - selection.length));
  const preview = services.filter(
    (service) => selection.includes(service) || suggestions.includes(service),
  );
  const visibleServices = showAllServices ? services : preview;
  const hiddenCount = services.length - preview.length;
  const eligible = staff.filter((member) => ids.every((id) => member.serviceIds.includes(id)));
  const selectedService = primary
    ? {
        ...primary,
        ...opening.data?.service,
        name: selection.map((line) => catalogueLabel(line.name)).join(" + "),
      }
    : null;
  const canContinue =
    selectedService &&
    opening.data &&
    opening.data.eligibleStaffIds.length > 0 &&
    opening.data.next !== null;
  const holdRequest = useRef(0);
  function chooseTime() {
    if (!opening.data?.next) return;
    setDate(localDateKey(opening.data.next.startsAt, timeZone));
    setAvailability(null);
    setAvailabilityState("loading");
    setStep(2);
  }

  // Step changes move focus to the step heading, so keyboard and screen
  // reader users land on the new step (docs/UX-JOURNEYS.md §7.4).
  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      headingRef.current?.focus({ preventScroll: true });
      headingRef.current?.closest(".visit-sheet")?.scrollIntoView?.({ block: "start" });
    }
  }, [step]);

  useEffect(() => {
    if (step !== 2 || serviceId === null) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({ service: serviceId, date });
    if (extra) params.set("extra", extra);

    if (staffId !== null) {
      params.set("staff", staffId);
    }

    void apiGet<AvailabilityResponse>(`/api/v1/availability?${params.toString()}`, {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        return;
      }

      if (result.ok) {
        setAvailability(result.data);
        setAvailabilityState("ok");
      } else {
        // Never leave stale slots looking bookable while the error is shown.
        setAvailability(null);
        setAvailabilityState("error");
      }
    });

    return () => controller.abort();
  }, [step, serviceId, extra, date, staffId, refreshKey]);

  /** Releases the current hold on the server (best effort) and forgets it. */
  function releaseHold() {
    holdRequest.current += 1;
    setPendingSlot(null);
    setSlotError(null);
    const current = hold;

    setHold(null);
    setHoldExpired(false);

    if (current !== null) {
      void apiDelete(`/api/v1/holds/${current.id}`, { headers: bearer(current.manageToken) });
    }
  }

  function selectService(id: string) {
    releaseHold();
    setEdited(true);
    const next = ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
    setIds(next);
    setAvailability(null);
    const member = staff.find((entry) => entry.id === staffId);
    if (member && !next.every((value) => member.serviceIds.includes(value))) setStaffId(null);
  }

  function changeDate(next: string) {
    if (next === date) {
      return;
    }

    releaseHold();
    setAvailabilityState("loading");
    setDate(next);
  }

  function changeStaff(next: string | null) {
    if (next === staffId) {
      return;
    }

    releaseHold();
    setAvailabilityState("loading");
    setStaffId(next);
  }

  async function selectSlot(startsAt: string) {
    if (serviceId === null) {
      return;
    }

    releaseHold();
    const attempt = holdRequest.current;
    setPendingSlot(startsAt);
    setSlotError(null);

    const result = await apiPost<HoldResponse>("/api/v1/holds", {
      serviceId,
      startsAt,
      ...(extra ? { additionalServices: ids.slice(1) } : {}),
      ...(staffId === null ? { anyBarber: true } : { staffId }),
    });
    if (holdRequest.current !== attempt) {
      if (result.ok)
        void apiDelete("/api/v1/holds/" + result.data.id, {
          headers: bearer(result.data.manageToken),
        });
      return;
    }
    setPendingSlot(null);

    if (result.ok) {
      setHold(result.data);
      setHoldExpired(false);
      return;
    }

    switch (result.code) {
      case "SERVICE_NOT_FOUND":
      case "STAFF_NOT_FOUND":
        setSlotError("selection.changed");
        break;
      case "SLOT_TAKEN":
        setSlotError("booking.time.slotTaken");
        setRefreshKey((key) => key + 1);
        break;
      case "RATE_LIMITED":
        if (!startRetryTimer(result.details)) setSlotError("booking.time.rateLimited");
        break;
      case "BOOKING_UNAVAILABLE":
        setSlotError("booking.time.unavailable");
        break;
      default:
        setSlotError("booking.time.errorGeneric");
    }
  }

  function expireHold() {
    setHoldExpired(true);
    setRefreshKey((key) => key + 1);
  }

  function pickAgain() {
    releaseHold();
    setRefreshKey((key) => key + 1);
    setStep(2);
  }

  function bookAnother() {
    setHold(null);
    setHoldExpired(false);
    setEdited(true);
    setStaffId(null);
    setIds([]);
    setConfirmation(null);
    setSlotError(null);
    setStep(1);
  }

  const staffName =
    hold === null
      ? null
      : (staff.find((member) => member.id === hold.staffId)?.displayName ?? null);

  return (
    <div className="visit-process flex flex-col gap-5" data-step={step}>
      {step !== 4 && <StepIndicator step={step} />}

      {step === 1 ? (
        <section className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="font-heading text-h1 text-foreground sm:text-display"
            >
              {t("booking.service.heading")}
            </h2>
            <p className="text-small text-muted-foreground">{t("booking.service.intro")}</p>
          </div>

          {!edited && !catalogueError && (missing || repeat || (preferredStaffId && !staffId)) ? (
            <div role="status" className="rounded-lg border bg-muted px-4 py-3 text-small">
              {t(
                missing
                  ? "selection.missing"
                  : preferredStaffId && !staffId
                    ? "selection.other"
                    : "selection.repeat",
              )}
            </div>
          ) : null}
          {catalogueError ? (
            <ErrorState
              title={t("booking.service.errorTitle")}
              description={t("booking.service.errorDescription")}
              action={
                <Button asChild variant="outline" size="sm">
                  <a href="/book">{t("booking.service.retry")}</a>
                </Button>
              }
            />
          ) : services.length === 0 ? (
            <EmptyState
              title={t("booking.service.emptyTitle")}
              description={t("booking.service.emptyDescription")}
              action={
                <Button asChild variant="outline" size="sm">
                  <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              <fieldset
                id="booking-services"
                ref={serviceList}
                className="flex min-w-0 flex-col gap-2"
              >
                <legend className="sr-only">{t("booking.service.groupLabel")}</legend>
                {visibleServices.map((service) => {
                  const selected = ids.includes(service.id);
                  const priceLine = t("services.priceDuration", {
                    price: formatPaise(service.pricePaise),
                    minutes: service.durationMinutes,
                  });

                  return (
                    <label
                      key={service.id}
                      className={cn(
                        "flex min-h-touch-lg cursor-pointer items-center gap-3 rounded-lg border px-4 py-2.5",
                        selected
                          ? "border-ink bg-accent"
                          : "border-border bg-background hover:bg-muted",
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={!selected && ids.length >= MAX_SERVICES}
                        name="booking-service"
                        value={service.id}
                        checked={selected}
                        onChange={() => selectService(service.id)}
                        aria-label={t("booking.service.selectLabel", {
                          service: catalogueLabel(service.name),
                          price: formatPaise(service.pricePaise),
                          minutes: service.durationMinutes,
                        })}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className="flex size-5 shrink-0 items-center justify-center rounded-sm border border-input bg-background peer-checked:border-ink peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring"
                      >
                        {selected ? <Check className="size-4 text-primary-foreground" /> : null}
                      </span>
                      <ServiceIcon slug={service.slug} className="visit-service-icon" />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <span className="text-label font-medium text-foreground">
                          {catalogueLabel(service.name)}
                        </span>
                        <span className="text-small text-muted-foreground tabular-nums">
                          {priceLine}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              {hiddenCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full scroll-mb-44 bg-muted text-primary hover:bg-accent hover:text-primary"
                  aria-expanded={showAllServices}
                  aria-controls="booking-services"
                  onClick={(event) => {
                    const button = event.currentTarget;
                    const firstNew = services.findIndex((service) => !preview.includes(service));
                    setShowAllServices(!showAllServices);
                    requestAnimationFrame(() => {
                      if (!button.isConnected) return;
                      const input = serviceList.current?.querySelectorAll("input")[firstNew];
                      if (showAllServices || !input || input.disabled) {
                        button.scrollIntoView?.({ block: "nearest" });
                      } else {
                        input.focus({ preventScroll: true });
                        input.closest("label")?.scrollIntoView?.({ block: "center" });
                      }
                    });
                  }}
                >
                  {showAllServices
                    ? t("booking.service.less")
                    : t("booking.service.more", { count: hiddenCount })}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "motion-safe:transition-transform",
                      showAllServices && "rotate-180",
                    )}
                  />
                </Button>
              )}
            </div>
          )}

          {ids.length >= MAX_SERVICES && (
            <p role="status">{t("selection.limit", { count: MAX_SERVICES })}</p>
          )}
          <StickyBar>
            {serviceId && (
              <div role="status" className="mb-2 text-small text-muted-foreground">
                <OpeningText opening={opening} />
                {staffId && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                    <span>{staff.find((member) => member.id === staffId)?.displayName}</span>
                    <button
                      type="button"
                      className="underline underline-offset-4"
                      onClick={() => {
                        setEdited(true);
                        changeStaff(null);
                      }}
                    >
                      {t("selection.any")}
                    </button>
                  </div>
                )}
              </div>
            )}
            {selectedService === null ? (
              <p className="text-small text-muted-foreground">
                {t("booking.service.continueHint")}
              </p>
            ) : (
              opening.data && (
                <p className="flex flex-wrap justify-between gap-1 text-small">
                  <span className="font-medium">{selectedService.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {t("services.priceDuration", {
                      price: formatPaise(selectedService.pricePaise),
                      minutes: selectedService.durationMinutes,
                    })}
                  </span>
                </p>
              )
            )}
            <Button className="mt-2 w-full" onClick={chooseTime} disabled={!canContinue}>
              {t("common.continue")}
            </Button>
          </StickyBar>
        </section>
      ) : null}

      {step === 2 && selectedService !== null ? (
        <TimeStep
          retryAt={retryAt}
          service={selectedService}
          staff={eligible}
          timeZone={timeZone}
          staffId={staffId}
          onStaffChange={changeStaff}
          date={date}
          dates={dates}
          onDateChange={changeDate}
          availability={availability}
          availabilityState={availabilityState}
          onRetry={() => setRefreshKey((key) => key + 1)}
          hold={hold}
          holdExpired={holdExpired}
          onHoldExpire={expireHold}
          pendingSlot={pendingSlot}
          slotError={slotError ? t(slotError) : null}
          onSelectSlot={(startsAt) => void selectSlot(startsAt)}
          onPickAgain={pickAgain}
          onContinue={() => setStep(3)}
          onBack={() => {
            releaseHold();
            opening.retry();
            setStep(1);
          }}
          headingRef={headingRef}
        />
      ) : null}

      {step === 3 && selectedService !== null && hold !== null ? (
        <ConfirmStep
          retryAt={retryAt}
          onRateLimited={startRetryTimer}
          hold={hold}
          service={selectedService}
          staffName={staffName}
          timeZone={timeZone}
          holdExpired={holdExpired}
          onHoldExpire={expireHold}
          onBackToTime={pickAgain}
          onBack={() => setStep(2)}
          onConfirmed={(booking, consent) => {
            if (booking.manageToken)
              rememberBooking({ id: booking.id, token: booking.manageToken });
            setConfirmation(booking);
            setConfirmationConsent(consent);
            setStep(4);
          }}
          headingRef={headingRef}
        />
      ) : null}

      {step === 4 && confirmation !== null ? (
        <ConfirmationStep
          booking={confirmation}
          timeZone={timeZone}
          consent={confirmationConsent}
          onBookAnother={bookAnother}
          headingRef={headingRef}
        />
      ) : null}
    </div>
  );
}
