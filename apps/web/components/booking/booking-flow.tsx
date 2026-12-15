"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";

import { ConfirmationStep } from "@/components/booking/confirmation-step";
import { ConfirmStep } from "@/components/booking/confirm-step";
import { StepIndicator, type BookingStep } from "@/components/booking/step-indicator";
import { StickyBar } from "@/components/booking/sticky-bar";
import { TimeStep } from "@/components/booking/time-step";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { apiDelete, apiGet, apiPost, bearer } from "@/lib/api-client";
import { addDays, nextOpenDate } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";
import { cn } from "@/lib/utils";
import type { AvailabilityResponse } from "@/lib/server/availability";
import type { BookingDetails } from "@/lib/server/bookings";
import type { CatalogueService, StaffMember } from "@/lib/server/catalogue";
import type { HoldResponse } from "@/lib/server/holds";

/** The date strip covers the book-ahead window, today first (SPEC §6: 30 days). */
export const BOOKING_DAYS = 30;

export interface BookingFlowProps {
  services: CatalogueService[];
  staff: StaffMember[];
  timeZone: string;
  /** Today in the shop zone, decided on the server for a stable first render. */
  today: string;
  /** ?service=slug preselection; ignored when it matches nothing. */
  preselectedSlug?: string;
  /** The catalogue read failed: show an error state, not an empty menu. */
  catalogueError?: boolean;
}

/**
 * Customer booking flow (docs/UX-JOURNEYS.md §4): service → barber and time
 * (with a server hold) → OTP, summary and consent → confirmation.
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
  preselectedSlug,
  catalogueError = false,
}: BookingFlowProps) {
  const [step, setStep] = useState<BookingStep>(1);
  const [serviceId, setServiceId] = useState<string | null>(() => {
    const match = services.find((service) => service.slug === preselectedSlug);

    return match?.id ?? null;
  });
  const [staffId, setStaffId] = useState<string | null>(null);
  const [date, setDate] = useState(() => nextOpenDate(today, shop.closedWeekday));
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [availabilityState, setAvailabilityState] = useState<"loading" | "ok" | "error">("loading");
  const [refreshKey, setRefreshKey] = useState(0);
  const [hold, setHold] = useState<HoldResponse | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);
  const [pendingSlot, setPendingSlot] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<BookingDetails | null>(null);
  const [confirmationConsent, setConfirmationConsent] = useState({
    bookingMessages: false,
    marketingMessages: false,
  });

  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef<BookingStep>(step);

  const dates = useMemo(
    () => Array.from({ length: BOOKING_DAYS }, (_, index) => addDays(today, index)),
    [today],
  );

  const selectedService = services.find((service) => service.id === serviceId) ?? null;

  // Step changes move focus to the step heading, so keyboard and screen
  // reader users land on the new step (docs/UX-JOURNEYS.md §7.4).
  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      headingRef.current?.focus();
    }
  }, [step]);

  useEffect(() => {
    if (step !== 2 || serviceId === null) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({ service: serviceId, date });

    if (staffId !== null) {
      params.set("staff", staffId);
    }

    setAvailabilityState("loading");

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
  }, [step, serviceId, date, staffId, refreshKey]);

  /** Releases the current hold on the server (best effort) and forgets it. */
  function releaseHold() {
    const current = hold;

    setHold(null);
    setHoldExpired(false);

    if (current !== null) {
      void apiDelete(`/api/v1/holds/${current.id}`, { headers: bearer(current.manageToken) });
    }
  }

  function selectService(id: string) {
    if (id === serviceId) {
      return;
    }

    releaseHold();
    setServiceId(id);
    setAvailability(null);

    const member = staff.find((entry) => entry.id === staffId);

    if (staffId !== null && member !== undefined && !member.serviceIds.includes(id)) {
      setStaffId(null);
    }
  }

  function changeDate(next: string) {
    if (next === date) {
      return;
    }

    releaseHold();
    setDate(next);
  }

  function changeStaff(next: string | null) {
    if (next === staffId) {
      return;
    }

    releaseHold();
    setStaffId(next);
  }

  async function selectSlot(startsAt: string) {
    if (serviceId === null) {
      return;
    }

    releaseHold();
    setPendingSlot(startsAt);
    setSlotError(null);

    const result = await apiPost<HoldResponse>(
      "/api/v1/holds",
      staffId === null
        ? { serviceId, startsAt, anyBarber: true }
        : { serviceId, startsAt, staffId },
    );

    setPendingSlot(null);

    if (result.ok) {
      setHold(result.data);
      setHoldExpired(false);
      return;
    }

    switch (result.code) {
      case "SLOT_TAKEN":
        setSlotError(t("booking.time.slotTaken"));
        setRefreshKey((key) => key + 1);
        break;
      case "RATE_LIMITED":
        setSlotError(t("booking.time.rateLimited"));
        break;
      case "BOOKING_UNAVAILABLE":
        setSlotError(t("booking.time.unavailable"));
        break;
      default:
        setSlotError(t("booking.time.errorGeneric"));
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
    setConfirmation(null);
    setSlotError(null);
    setStep(1);
  }

  const staffName =
    hold === null
      ? null
      : (staff.find((member) => member.id === hold.staffId)?.displayName ?? null);

  return (
    <div className="flex flex-col gap-6">
      <StepIndicator step={step} />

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
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">{t("booking.service.groupLabel")}</legend>
              {services.map((service) => {
                const selected = service.id === serviceId;
                const priceLine = t("services.priceDuration", {
                  price: formatPaise(service.pricePaise),
                  minutes: service.durationMinutes,
                });

                return (
                  <label
                    key={service.id}
                    className={cn(
                      "flex min-h-touch-lg cursor-pointer items-start gap-3 rounded-lg border px-4 py-3",
                      selected
                        ? "border-ink bg-accent"
                        : "border-border bg-background hover:bg-muted",
                    )}
                  >
                    <input
                      type="radio"
                      name="booking-service"
                      value={service.id}
                      checked={selected}
                      onChange={() => selectService(service.id)}
                      aria-label={t("booking.service.selectLabel", {
                        service: service.name,
                        price: formatPaise(service.pricePaise),
                        minutes: service.durationMinutes,
                      })}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-input bg-background peer-checked:border-ink peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring"
                    >
                      {selected ? <span className="size-2 rounded-full bg-ink" /> : null}
                    </span>
                    <span className="flex flex-1 flex-col gap-0.5">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-label font-medium text-foreground">
                          {service.name}
                        </span>
                        {selected ? (
                          <Check aria-hidden="true" className="size-4 text-foreground" />
                        ) : null}
                      </span>
                      <span className="text-small text-muted-foreground">{priceLine}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}

          <StickyBar>
            {selectedService === null ? (
              <p className="text-small text-muted-foreground">
                {t("booking.service.continueHint")}
              </p>
            ) : (
              <p className="flex justify-between gap-4 text-small">
                <span className="font-medium">{selectedService.name}</span>
                <span className="tabular-nums text-muted-foreground">
                  {t("services.priceDuration", {
                    price: formatPaise(selectedService.pricePaise),
                    minutes: selectedService.durationMinutes,
                  })}
                </span>
              </p>
            )}
            <Button
              className="mt-2 w-full"
              onClick={() => setStep(2)}
              disabled={selectedService === null}
            >
              {t("common.continue")}
            </Button>
          </StickyBar>
        </section>
      ) : null}

      {step === 2 && selectedService !== null ? (
        <TimeStep
          service={selectedService}
          staff={staff}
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
          slotError={slotError}
          onSelectSlot={(startsAt) => void selectSlot(startsAt)}
          onPickAgain={pickAgain}
          onContinue={() => setStep(3)}
          onBack={() => setStep(1)}
          headingRef={headingRef}
        />
      ) : null}

      {step === 3 && selectedService !== null && hold !== null ? (
        <ConfirmStep
          hold={hold}
          service={selectedService}
          staffName={staffName}
          timeZone={timeZone}
          holdExpired={holdExpired}
          onHoldExpire={expireHold}
          onBackToTime={pickAgain}
          onBack={() => setStep(2)}
          onConfirmed={(booking, consent) => {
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
