"use client";

import { useState, type RefObject } from "react";
import { ArrowLeft, Check } from "lucide-react";

import { DevCodeBox } from "@/components/dev-code-box";
import { HoldCountdown } from "@/components/booking/hold-countdown";
import { StickyBar } from "@/components/booking/sticky-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { BookingDetails } from "@/lib/server/bookings";
import type { CatalogueService } from "@/lib/server/catalogue";
import type { CouponQuote } from "@/lib/server/coupons";
import type { HoldResponse } from "@/lib/server/holds";
import { apiPost, bearer, type ApiFailure } from "@/lib/api-client";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { useLanguage, useCatalogueLabel, useT } from "@/lib/messages/customer";
import type { MessageKey } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import { useResendCooldown } from "@/lib/use-resend-cooldown";

export interface ConfirmStepProps {
  hold: HoldResponse;
  service: CatalogueService;
  staffName: string | null;
  timeZone: string;
  holdExpired: boolean;
  onHoldExpire: () => void;
  onBackToTime: () => void;
  onBack: () => void;
  onConfirmed: (
    booking: BookingDetails,
    consent: { bookingMessages: boolean; marketingMessages: boolean },
  ) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

type FormError = { message: MessageKey; values?: { limit: number }; action?: "manage" | "time" };

interface OtpResponse {
  sent: true;
  expiresAt: string;
  /** Development only; the API never includes it in production. */
  devCode?: string;
}

/** Digits only: the +91 prefix is fixed, so only the national number is kept. */
function digitsOnly(value: string, maxLength: number): string {
  return value.replace(/\D/g, "").slice(0, maxLength);
}

function failureToOtpError(failure: ApiFailure): MessageKey {
  switch (failure.code) {
    case "OTP_INVALID":
      return "booking.confirm.errorOtpInvalid";
    case "OTP_EXPIRED":
      return "booking.confirm.errorOtpExpired";
    case "OTP_ATTEMPTS_EXCEEDED":
      return "booking.confirm.errorOtpAttempts";
    case "RATE_LIMITED":
      return "booking.confirm.errorRateLimited";
    case "VALIDATION_ERROR":
      return "booking.confirm.mobileError";
    default:
      return "booking.confirm.errorUnavailable";
  }
}

function failureToConfirmError(failure: ApiFailure): FormError {
  switch (failure.code) {
    case "OTP_INVALID":
      return { message: "booking.confirm.errorOtpInvalid" };
    case "OTP_EXPIRED":
      return { message: "booking.confirm.errorOtpExpired" };
    case "OTP_ATTEMPTS_EXCEEDED":
      return { message: "booking.confirm.errorOtpAttempts" };
    case "RATE_LIMITED":
      return { message: "booking.confirm.errorRateLimited" };
    case "MAX_UPCOMING_BOOKINGS": {
      const limit =
        typeof failure.details === "object" &&
        failure.details !== null &&
        typeof (failure.details as Record<string, unknown>).limit === "number"
          ? ((failure.details as Record<string, unknown>).limit as number)
          : null;

      return {
        message:
          limit === null
            ? "booking.confirm.errorMaxUpcomingGeneric"
            : "booking.confirm.errorMaxUpcoming",
        ...(limit === null ? {} : { values: { limit } }),
        action: "manage",
      };
    }
    case "HOLD_EXPIRED":
      return { message: "booking.confirm.errorHoldExpired", action: "time" };
    case "SELECTION_CHANGED":
      return { message: "selection.changed", action: "time" };
    case "SLOT_TAKEN":
      return { message: "booking.confirm.errorSlotTaken", action: "time" };
    case "NETWORK_ERROR":
      return { message: "booking.confirm.errorNetwork" };
    case "BOOKING_UNAVAILABLE":
      return { message: "booking.confirm.errorUnavailable" };
    default:
      return { message: "booking.confirm.errorGeneric" };
  }
}

function failureToCouponError(failure: ApiFailure): MessageKey {
  switch (failure.code) {
    case "COUPON_NOT_FOUND":
      return "booking.confirm.couponNotFound";
    case "COUPON_INACTIVE":
      return "booking.confirm.couponInactive";
    case "COUPON_NOT_STARTED":
      return "booking.confirm.couponNotStarted";
    case "COUPON_EXPIRED":
      return "booking.confirm.couponExpired";
    case "COUPON_MIN_ORDER":
      return "booking.confirm.couponMinOrder";
    case "COUPON_USAGE_LIMIT":
      return "booking.confirm.couponUsageLimit";
    case "COUPON_INVALID":
      return "booking.confirm.couponInvalid";
    case "RATE_LIMITED":
      return "booking.confirm.errorRateLimited";
    case "NETWORK_ERROR":
      return "booking.confirm.errorNetwork";
    default:
      return "booking.confirm.couponErrorGeneric";
  }
}

/**
 * Step 3 (docs/UX-JOURNEYS.md §4.3): OTP, summary, the two separate consents
 * and the pay-at-shop note. The OTP is verified by the confirm request - there
 * is no separate verify endpoint - so the button stays disabled until a
 * 6-digit code is entered and the server's answer is final.
 */
export function ConfirmStep({
  hold,
  service,
  staffName,
  timeZone,
  holdExpired,
  onHoldExpire,
  onBackToTime,
  onBack,
  onConfirmed,
  headingRef,
}: ConfirmStepProps) {
  const language = useLanguage();
  const t = useT();
  const catalogueLabel = useCatalogueLabel();
  const [mobile, setMobile] = useState("");
  const [mobileError, setMobileError] = useState<MessageKey | null>(null);
  const [fullName, setFullName] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [bookingMessages, setBookingMessages] = useState(false);
  const [marketingMessages, setMarketingMessages] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [resendIn, startCooldown] = useResendCooldown();
  const [couponCode, setCouponCode] = useState("");
  const [couponQuote, setCouponQuote] = useState<CouponQuote | null>(null);
  const [couponChecking, setCouponChecking] = useState(false);
  const [couponError, setCouponError] = useState<MessageKey | null>(null);

  const mobileValid = /^\d{10}$/.test(mobile);
  const canConfirm = otpSent && otpCode.length === 6 && mobileValid && !confirming && !holdExpired;
  const payablePaise = Math.max(0, hold.pricePaise - (couponQuote?.discountPaise ?? 0));

  async function sendCode() {
    if (!mobileValid) {
      setMobileError("booking.confirm.mobileError");
      return;
    }

    setMobileError(null);
    setError(null);
    setSending(true);
    const result = await apiPost<OtpResponse>("/api/v1/otp", { mobile });
    setSending(false);

    if (result.ok) {
      setOtpSent(true);
      setDevCode(result.data.devCode ?? null);
      setOtpCode("");
      startCooldown();
    } else {
      setError({ message: failureToOtpError(result) });
    }
  }

  async function applyCoupon() {
    const code = couponCode.trim();

    if (code.length === 0) {
      return;
    }

    setCouponChecking(true);
    setCouponError(null);

    const result = await apiPost<CouponQuote>(
      "/api/v1/coupons/validate",
      { holdId: hold.id, code },
      { headers: bearer(hold.manageToken) },
    );

    setCouponChecking(false);

    if (result.ok) {
      setCouponQuote(result.data);
      setCouponCode(result.data.code);
      return;
    }

    setCouponQuote(null);
    setCouponError(failureToCouponError(result));
  }

  async function confirmBooking() {
    setError(null);
    setConfirming(true);

    const result = await apiPost<BookingDetails>("/api/v1/bookings", {
      holdId: hold.id,
      manageToken: hold.manageToken,
      mobile,
      otpCode,
      ...(fullName.trim().length > 0 ? { fullName: fullName.trim() } : {}),
      ...(couponQuote === null ? {} : { couponCode: couponQuote.code }),
      consent: { bookingMessages, marketingMessages },
    });

    setConfirming(false);

    if (result.ok) {
      onConfirmed(result.data, { bookingMessages, marketingMessages });
      return;
    }

    const mapped = failureToConfirmError(result);
    setError(mapped);

    if (mapped.action === "time") {
      onHoldExpire();
    }
  }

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
          {t("booking.confirm.heading")}
        </h2>
      </div>

      {holdExpired ? (
        <Alert variant="destructive">
          <AlertTitle>{t("booking.confirm.holdExpiredTitle")}</AlertTitle>
          <AlertDescription>
            <p>{t("booking.confirm.holdExpiredDescription")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={onBackToTime}>
              {t("booking.confirm.backToTime")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <HoldCountdown expiresAt={hold.expiresAt} timeZone={timeZone} onExpire={onHoldExpire} />
      )}

      {error !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{t(error.message, error.values)}</AlertTitle>
          {error.action === "manage" ? (
            <AlertDescription>
              <Button asChild variant="outline" size="sm" className="mt-2">
                <a href="/my-bookings">{t("booking.confirm.manageBookings")}</a>
              </Button>
            </AlertDescription>
          ) : error.action === "time" ? (
            <AlertDescription>
              <Button variant="outline" size="sm" className="mt-2" onClick={onBackToTime}>
                {t("booking.confirm.backToTime")}
              </Button>
            </AlertDescription>
          ) : null}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2">
        <label htmlFor="booking-mobile" className="text-label font-medium text-foreground">
          {t("booking.confirm.mobileLabel")}
        </label>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-body text-muted-foreground">
            +91
          </span>
          <Input
            id="booking-mobile"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={10}
            value={mobile}
            aria-invalid={mobileError !== null}
            aria-describedby="booking-mobile-hint booking-mobile-error"
            placeholder={t("booking.confirm.mobilePlaceholder")}
            onChange={(event) => {
              setMobile(digitsOnly(event.target.value, 10));
              setMobileError(null);
              setOtpSent(false);
              setDevCode(null);
            }}
          />
        </div>
        <p id="booking-mobile-hint" className="text-small text-muted-foreground">
          {t("booking.confirm.mobileHint")}
        </p>
        {mobileError !== null ? (
          <p id="booking-mobile-error" className="text-small text-destructive">
            {t(mobileError)}
          </p>
        ) : (
          <p id="booking-mobile-error" hidden />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={sendCode} disabled={sending || !mobileValid}>
            {sending ? <Spinner label="" /> : null}
            {sending ? t("booking.confirm.sendingCode") : t("booking.confirm.sendCode")}
          </Button>
          {otpSent ? (
            <>
              <span className="flex items-center gap-1 text-small text-muted-foreground">
                <Check aria-hidden="true" className="size-4 text-foreground" />
                {t("booking.confirm.otpSent", { mobile: `+91 ${mobile}` })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={sendCode}
                disabled={sending || resendIn > 0}
              >
                {resendIn > 0
                  ? t("booking.confirm.resendIn", { seconds: resendIn })
                  : t("booking.confirm.resend")}
              </Button>
            </>
          ) : null}
        </div>
        <DevCodeBox code={devCode} />
      </div>

      {otpSent ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="booking-otp" className="text-label font-medium text-foreground">
            {t("booking.confirm.otpLabel")}
          </label>
          <Input
            id="booking-otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otpCode}
            aria-describedby="booking-otp-hint"
            onChange={(event) => setOtpCode(digitsOnly(event.target.value, 6))}
            className="max-w-40 text-center tracking-[0.5em]"
          />
          <p id="booking-otp-hint" className="text-small text-muted-foreground">
            {t("booking.confirm.otpHint")}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <label htmlFor="booking-name" className="text-label font-medium text-foreground">
          {t("booking.confirm.nameLabel")}
        </label>
        <Input
          id="booking-name"
          type="text"
          autoComplete="name"
          maxLength={120}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
        />
      </div>

      <section aria-labelledby="summary-heading" className="flex flex-col gap-2">
        <h3 id="summary-heading" className="font-heading text-h3 text-foreground">
          {t("booking.confirm.summaryHeading")}
        </h3>
        <dl className="flex flex-col gap-1 rounded-lg border border-border px-4 py-3 text-small">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{catalogueLabel(service.name)}</dt>
            <dd className="tabular-nums">{formatPaise(hold.pricePaise)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">
              {staffName ?? t("booking.confirm.barberFallback")}
            </dt>
            <dd>
              {formatDateInZone(hold.startsAt, timeZone, language)} ·{" "}
              {formatTimeInZone(hold.startsAt, timeZone, language)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{t("booking.time.holdTitle")}</dt>
            <dd className="tabular-nums">
              {t("booking.confirm.summaryDuration", { minutes: hold.durationMinutes })}
            </dd>
          </div>
          {couponQuote !== null ? (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">
                {t("booking.confirm.couponAppliedLabel", { code: couponQuote.code })}
              </dt>
              <dd className="tabular-nums text-oxblood">
                -{formatPaise(couponQuote.discountPaise)}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-4 border-t border-border pt-1 font-medium">
            <dt>{t("booking.confirm.totalLabel")}</dt>
            <dd className="tabular-nums">{formatPaise(payablePaise)}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <label htmlFor="booking-coupon" className="text-label font-medium text-foreground">
            {t("booking.confirm.couponLabel")}
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="booking-coupon"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={40}
              value={couponCode}
              aria-describedby="booking-coupon-hint booking-coupon-status"
              aria-invalid={couponError !== null}
              onChange={(event) => {
                setCouponCode(event.target.value.toUpperCase());
                setCouponQuote(null);
                setCouponError(null);
              }}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={applyCoupon}
              disabled={couponChecking || couponCode.trim().length === 0}
            >
              {couponChecking ? <Spinner label="" /> : null}
              {couponChecking
                ? t("booking.confirm.couponChecking")
                : t("booking.confirm.couponApply")}
            </Button>
          </div>
          <p id="booking-coupon-hint" className="text-caption text-muted-foreground">
            {t("booking.confirm.couponHint")}
          </p>
          <div id="booking-coupon-status" aria-live="polite">
            {couponQuote !== null ? (
              <p className="text-small text-foreground">
                {t("booking.confirm.couponApplied", {
                  code: couponQuote.code,
                  discount: formatPaise(couponQuote.discountPaise),
                  total: formatPaise(couponQuote.totalPaise),
                })}
              </p>
            ) : couponError !== null ? (
              <p className="text-small text-destructive">{t(couponError)}</p>
            ) : null}
          </div>
        </div>

        <p className="text-caption text-muted-foreground">
          {t("booking.confirm.summaryPolicy")}{" "}
          <a href="/policies/cancellation" className="underline underline-offset-4">
            {t("booking.confirm.policyLink")}
          </a>
        </p>
      </section>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-label font-medium text-foreground">
          {t("booking.confirm.messagesHeading")}
        </legend>
        <CheckboxField
          id="consent-booking"
          label={t("booking.confirm.bookingUpdates")}
          checked={bookingMessages}
          onChange={(event) => setBookingMessages(event.target.checked)}
        />
        <CheckboxField
          id="consent-marketing"
          label={t("booking.confirm.marketing")}
          checked={marketingMessages}
          onChange={(event) => setMarketingMessages(event.target.checked)}
        />
        <p className="text-caption text-muted-foreground">{t("booking.confirm.consentNote")}</p>
      </fieldset>

      <section aria-labelledby="payment-heading" className="flex flex-col gap-1">
        <h3 id="payment-heading" className="text-label font-medium text-foreground">
          {t("booking.confirm.paymentHeading")}
        </h3>
        <p className="text-small text-foreground">{t("booking.confirm.payAtShop")}</p>
        <p className="text-caption text-muted-foreground">{t("booking.confirm.paymentNote")}</p>
      </section>

      <StickyBar>
        {!canConfirm ? (
          <p className="text-small text-muted-foreground">{t("booking.confirm.confirmHint")}</p>
        ) : null}
        <Button
          className="mt-2 w-full"
          onClick={confirmBooking}
          disabled={!canConfirm}
          aria-busy={confirming}
        >
          {confirming ? <Spinner label="" /> : null}
          {confirming ? t("booking.confirm.confirming") : t("booking.confirm.confirm")}
        </Button>
      </StickyBar>
    </section>
  );
}
