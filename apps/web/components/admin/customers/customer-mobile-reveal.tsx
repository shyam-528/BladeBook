"use client";

import { useActionState, useState } from "react";

import { revealCustomerMobileAction } from "@/app/admin/customers-actions";
import {
  initialCustomerActionState,
  type CustomerActionState,
} from "@/app/admin/customers-action-state";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";

import { actionErrorMessage } from "./customer-action-message";

/**
 * The customer's mobile, masked by default. The full number is only fetched by
 * an audited server action, only for the front desk, and only ever returned in
 * the action's success state - the page never receives it.
 */
export function CustomerMobileReveal({
  customerId,
  maskedMobile,
  canReveal,
}: {
  customerId: string;
  maskedMobile: string;
  canReveal: boolean;
}) {
  const [showNumber, setShowNumber] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (previous: CustomerActionState, form: FormData) => {
      const result = await revealCustomerMobileAction(previous, form);
      setShowNumber(result.revealedMobile !== undefined);
      return result;
    },
    initialCustomerActionState,
  );

  const revealed = showNumber ? state.revealedMobile : undefined;
  const error = actionErrorMessage(state);

  if (!canReveal) {
    return (
      <p className="text-small text-muted-foreground">
        {t("admin.customers.list.mobile", { mobile: maskedMobile })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-small text-muted-foreground">
        {t("admin.customers.detail.mobileLabel")}:{" "}
        <span className="text-foreground">{revealed ?? maskedMobile}</span>
      </p>

      <form action={formAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="customerId" value={customerId} />
        {revealed === undefined ? (
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {pending ? t("admin.customers.detail.revealing") : t("admin.customers.detail.reveal")}
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowNumber(false)}>
            {t("admin.customers.detail.hide")}
          </Button>
        )}
      </form>

      <p className="text-caption text-muted-foreground">{t("admin.customers.detail.revealNote")}</p>

      {error === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      )}
    </div>
  );
}
