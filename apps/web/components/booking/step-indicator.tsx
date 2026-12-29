"use client";

import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { useT } from "@/lib/messages/customer";

/** Steps of the booking flow; 4 is the confirmation screen. */
export type BookingStep = 1 | 2 | 3 | 4;

const STEP_KEYS = ["booking.steps.service", "booking.steps.time", "booking.steps.confirm"] as const;

/**
 * Ordered step indicator (docs/UX-JOURNEYS.md §7.2): an ordered list with
 * `aria-current="step"` and the text "Step 2 of 3", never dots alone.
 */
export function StepIndicator({ step }: { step: BookingStep }) {
  const t = useT();
  const visibleStep = Math.min(step, 3);

  return (
    <nav aria-label={t("booking.steps.label")} className="w-full">
      <p className="sr-only">{t("booking.steps.of", { current: visibleStep, total: 3 })}</p>
      <ol className="flex items-center gap-2">
        {STEP_KEYS.map((key, index) => {
          const number = (index + 1) as BookingStep;
          const current = step === number;
          const complete = step > number;
          const last = index === STEP_KEYS.length - 1;

          return (
            <li key={key} className={cn("flex items-center gap-2", !last && "flex-1")}>
              <span
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex min-h-touch items-center gap-2 text-small",
                  current ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full border text-caption",
                    complete
                      ? "border-ink bg-secondary text-secondary-foreground"
                      : current
                        ? "border-ink bg-primary text-primary-foreground"
                        : "border-border bg-background",
                  )}
                >
                  {complete ? <Check className="size-4" /> : number}
                </span>
                <span className={cn(!current && "hidden sm:inline")}>{t(key)}</span>
              </span>
              {last ? null : <span aria-hidden="true" className="h-px flex-1 bg-border" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
