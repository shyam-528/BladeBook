"use client";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { t } from "@/lib/messages";

/** Unexpected render errors in Settings: explained, with a retry. */
export default function SettingsError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-h1 text-foreground sm:text-display">
        {t("admin.settings.title")}
      </h1>
      <ErrorState
        title={t("admin.settings.states.errorTitle")}
        description={t("admin.settings.states.errorDescription")}
        action={
          <Button variant="outline" onClick={reset}>
            {t("admin.settings.states.retry")}
          </Button>
        }
      />
    </div>
  );
}
