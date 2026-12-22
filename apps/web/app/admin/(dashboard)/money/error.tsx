"use client";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { t } from "@/lib/messages";

/** Unexpected render errors in the Money area: explained, with a retry. */
export default function MoneyError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">
        {t("admin.money.title")}
      </h1>
      <ErrorState
        title={t("admin.money.states.errorTitle")}
        description={t("admin.money.states.errorDescription")}
        action={
          <Button variant="outline" onClick={reset}>
            {t("admin.money.states.retry")}
          </Button>
        }
      />
    </div>
  );
}
