"use client";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { t } from "@/lib/messages";

/** Unexpected render errors in the Customers area: explained, with a retry. */
export default function CustomersError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">
        {t("admin.customers.title")}
      </h1>
      <ErrorState
        title={t("admin.customers.states.errorTitle")}
        description={t("admin.customers.states.errorDescription")}
        action={
          <Button variant="outline" onClick={reset}>
            {t("admin.customers.states.retry")}
          </Button>
        }
      />
    </div>
  );
}
