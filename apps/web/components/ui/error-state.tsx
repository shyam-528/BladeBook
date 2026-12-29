"use client";

import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { cn } from "@/lib/utils";
import { useT } from "@/lib/messages/customer";

type ErrorStateProps = {
  title: string;
  description?: string;
  /** Short support reference (for example a request id), never a stack trace. */
  reference?: string;
  /** A retry button or link, provided by the caller. */
  action?: ReactNode;
  className?: string;
};

/**
 * Error state: plain-language message, retry action and an optional support
 * reference. role="alert" announces it once (docs/UX-JOURNEYS.md §1.6).
 */
function ErrorState({ title, description, reference, action, className }: ErrorStateProps) {
  const t = useT();
  return (
    <div
      role="alert"
      data-slot="error-state"
      className={cn(
        "flex flex-col items-start gap-3 rounded-lg border border-destructive/40 bg-[color-mix(in_srgb,var(--color-oxblood)_8%,var(--color-cream))] px-4 py-5 sm:px-6",
        className,
      )}
    >
      <AlertTriangle aria-hidden="true" className="size-6 text-destructive" />
      <h2 className="font-heading text-h3 text-foreground">{title}</h2>
      {description ? (
        <p className="max-w-prose text-small text-muted-foreground">{description}</p>
      ) : null}
      {reference ? (
        <p className="text-caption text-muted-foreground">
          {t("states.error.reference", { reference })}
        </p>
      ) : null}
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

export { ErrorState };
export type { ErrorStateProps };
