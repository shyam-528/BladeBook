"use client";

import { useActionState, useEffect, useRef } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { t } from "@/lib/messages";

import { initialSignInState } from "./sign-in-state";
import { signInAction } from "./actions";

function errorMessage(error: "invalid" | "validation" | "unavailable" | "rate_limited"): string {
  switch (error) {
    case "invalid":
      return t("admin.login.errorInvalid");
    case "validation":
      return t("admin.login.errorValidation");
    case "unavailable":
      return t("admin.login.errorUnavailable");
    case "rate_limited":
      return t("admin.login.errorRateLimited");
  }
}

/**
 * Staff sign-in form. Labels stay visible, field errors are tied to their
 * input with aria-describedby/aria-invalid, and the error summary is announced
 * once (role="alert") and receives focus after a failed submit.
 */
export function AdminLoginForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(signInAction, initialSignInState);
  const errorRef = useRef<HTMLDivElement>(null);
  const emailError = state.fieldErrors?.email === true;
  const passwordError = state.fieldErrors?.password === true;

  useEffect(() => {
    if (state.error) {
      errorRef.current?.focus();
    }
  }, [state]);

  return (
    <form action={formAction} className="flex w-full flex-col gap-5" noValidate>
      <input type="hidden" name="next" value={next} />

      {state.error ? (
        <div ref={errorRef} tabIndex={-1} className="outline-none">
          <Alert variant="destructive">
            <AlertTitle>{t("admin.login.errorTitle")}</AlertTitle>
            <AlertDescription>{errorMessage(state.error)}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor="admin-email">{t("admin.login.emailLabel")}</Label>
        <Input
          id="admin-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          placeholder={t("admin.login.emailPlaceholder")}
          aria-invalid={emailError || undefined}
          aria-describedby={emailError ? "admin-email-hint admin-email-error" : "admin-email-hint"}
        />
        <p id="admin-email-hint" className="text-small text-muted-foreground">
          {t("admin.login.emailHint")}
        </p>
        {emailError ? (
          <p id="admin-email-error" className="text-small text-destructive">
            {t("admin.login.emailError")}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="admin-password">{t("admin.login.passwordLabel")}</Label>
        <Input
          id="admin-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          placeholder={t("admin.login.passwordPlaceholder")}
          aria-invalid={passwordError || undefined}
          aria-describedby={
            passwordError ? "admin-password-hint admin-password-error" : "admin-password-hint"
          }
        />
        <p id="admin-password-hint" className="text-small text-muted-foreground">
          {t("admin.login.passwordHint")}
        </p>
        {passwordError ? (
          <p id="admin-password-error" className="text-small text-destructive">
            {t("admin.login.passwordError")}
          </p>
        ) : null}
      </div>

      <Button type="submit" size="lg" disabled={pending}>
        {pending ? (
          <>
            <Spinner label="" />
            {t("admin.login.submitting")}
          </>
        ) : (
          t("admin.login.submit")
        )}
      </Button>
    </form>
  );
}
