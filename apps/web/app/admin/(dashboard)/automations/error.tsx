"use client";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { t } from "@/lib/messages";

/**
 * Route error boundary for Automations. It shows a plain message and a retry,
 * never a stack trace or raw error text.
 */
export default function AutomationsError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">
        {t("admin.automations.title")}
      </h1>
      <ErrorState
        title={t("admin.automations.states.loadErrorTitle")}
        description={t("admin.automations.states.loadErrorDescription")}
        action={
          <Button variant="outline" onClick={() => reset()}>
            {t("admin.automations.states.retry")}
          </Button>
        }
      />
    </div>
  );
}
