"use client";

import { useState } from "react";

import { DevCodeBox } from "@/components/dev-code-box";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { apiPost, type ApiFailure } from "@/lib/api-client";
import { useT } from "@/lib/messages/customer";
import type { MessageKey } from "@/lib/messages";
import { useResendCooldown } from "@/lib/use-resend-cooldown";

export interface CustomerSession {
  token: string;
  mobile: string;
}

export interface SignInFormProps {
  onSignedIn: (session: CustomerSession) => void;
  /** Shown above the form, e.g. after an expired session. */
  notice?: string | null;
}

interface OtpResponse {
  sent: true;
  expiresAt: string;
  devCode?: string;
}

interface SessionResponse {
  token: string;
  expiresAt: string;
  customer: { fullName: string };
}

function digitsOnly(value: string, maxLength: number): string {
  return value.replace(/\D/g, "").slice(0, maxLength);
}

function otpError(failure: ApiFailure): MessageKey {
  switch (failure.code) {
    case "OTP_INVALID":
      return "myBookings.signIn.errorOtpInvalid";
    case "OTP_EXPIRED":
      return "myBookings.signIn.errorOtpExpired";
    case "OTP_ATTEMPTS_EXCEEDED":
      return "myBookings.signIn.errorOtpAttempts";
    case "RATE_LIMITED":
      return "myBookings.signIn.errorRateLimited";
    case "CUSTOMER_NOT_FOUND":
      return "myBookings.signIn.errorCustomerNotFound";
    case "SESSION_UNAVAILABLE":
    case "BOOKING_UNAVAILABLE":
      return "myBookings.signIn.errorUnavailable";
    case "VALIDATION_ERROR":
      return "myBookings.signIn.mobileError";
    default:
      return "myBookings.signIn.errorGeneric";
  }
}

/**
 * Mobile + OTP sign-in for My bookings (docs/UX-JOURNEYS.md §5.1).
 * The code is requested with purpose "session", so a booking code cannot be
 * replayed as a sign-in. No account and no password.
 */
export function SignInForm({ onSignedIn, notice }: SignInFormProps) {
  const t = useT();
  const [mobile, setMobile] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [mobileError, setMobileError] = useState<MessageKey | null>(null);
  const [resendIn, startCooldown] = useResendCooldown();

  const mobileValid = /^\d{10}$/.test(mobile);

  async function sendCode() {
    if (!mobileValid) {
      setMobileError("myBookings.signIn.mobileError");
      return;
    }

    setMobileError(null);
    setError(null);
    setSending(true);
    const result = await apiPost<OtpResponse>("/api/v1/otp", {
      mobile,
      purpose: "session",
    });
    setSending(false);

    if (result.ok) {
      setOtpSent(true);
      setOtpCode("");
      setDevCode(result.data.devCode ?? null);
      startCooldown();
    } else {
      setError(otpError(result));
    }
  }

  async function signIn() {
    setError(null);
    setVerifying(true);
    const result = await apiPost<SessionResponse>("/api/v1/me/session", {
      mobile,
      otpCode,
    });
    setVerifying(false);

    if (result.ok) {
      onSignedIn({ token: result.data.token, mobile });
      return;
    }

    setError(otpError(result));
  }

  return (
    <section aria-labelledby="sign-in-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="sign-in-heading" className="font-heading text-h2 text-foreground">
          {t("myBookings.signIn.heading")}
        </h2>
        <p className="text-small text-muted-foreground">{t("myBookings.signIn.intro")}</p>
      </div>

      {notice ? (
        <Alert variant="notice">
          <AlertTitle>{notice}</AlertTitle>
        </Alert>
      ) : null}

      {error !== null ? (
        <Alert variant="destructive">
          <AlertTitle>{t(error)}</AlertTitle>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2">
        <label htmlFor="sign-in-mobile" className="text-label font-medium text-foreground">
          {t("myBookings.signIn.mobileLabel")}
        </label>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-body text-muted-foreground">
            +91
          </span>
          <Input
            id="sign-in-mobile"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={10}
            value={mobile}
            aria-invalid={mobileError !== null}
            aria-describedby="sign-in-mobile-hint sign-in-mobile-error"
            placeholder={t("myBookings.signIn.mobilePlaceholder")}
            onChange={(event) => {
              setMobile(digitsOnly(event.target.value, 10));
              setMobileError(null);
              setOtpSent(false);
              setDevCode(null);
            }}
          />
        </div>
        <p id="sign-in-mobile-hint" className="text-small text-muted-foreground">
          {t("myBookings.signIn.mobileHint")}
        </p>
        <p id="sign-in-mobile-error" className="text-small text-destructive">
          {mobileError ? t(mobileError) : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={sendCode} disabled={sending || !mobileValid}>
            {sending ? <Spinner label="" /> : null}
            {sending ? t("myBookings.signIn.sendingCode") : t("myBookings.signIn.sendCode")}
          </Button>
          {otpSent ? (
            <Button variant="ghost" size="sm" onClick={sendCode} disabled={sending || resendIn > 0}>
              {resendIn > 0
                ? t("myBookings.signIn.resendIn", { seconds: resendIn })
                : t("myBookings.signIn.resend")}
            </Button>
          ) : null}
        </div>
        <DevCodeBox code={devCode} />
      </div>

      {otpSent ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="sign-in-otp" className="text-label font-medium text-foreground">
            {t("myBookings.signIn.otpLabel")}
          </label>
          <Input
            id="sign-in-otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otpCode}
            aria-describedby="sign-in-otp-hint"
            onChange={(event) => setOtpCode(digitsOnly(event.target.value, 6))}
            className="max-w-40 text-center tracking-[0.5em]"
          />
          <p id="sign-in-otp-hint" className="text-small text-muted-foreground">
            {t("myBookings.signIn.otpHint")}
          </p>
          <Button
            onClick={signIn}
            disabled={verifying || otpCode.length !== 6}
            aria-busy={verifying}
          >
            {verifying ? <Spinner label="" /> : null}
            {verifying ? t("myBookings.signIn.verifying") : t("myBookings.signIn.verify")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
