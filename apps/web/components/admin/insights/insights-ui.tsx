import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Shared presentation for the Insights cards (Phase 6 T7, UX §6.6).
 *
 * Values arrive already computed by lib/domain/insights.ts; this file only
 * formats them. Bars are decorative (`aria-hidden`): the same value is always
 * written as text next to them, so colour is never the only encoding.
 */

const percentFormat = new Intl.NumberFormat("en-IN", {
  style: "percent",
  maximumFractionDigits: 1,
});

/** A 0-100 percentage from the server, e.g. 62.5 -> "62.5%"; "–" when null. */
export function formatPercent(percent: number | null): string {
  return percent === null ? "–" : percentFormat.format(percent / 100);
}

export function MetricCard({
  id,
  title,
  definition,
  children,
}: {
  id: string;
  title: string;
  definition: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
    >
      <header className="flex flex-col gap-1">
        <h2 id={id} className="font-heading text-h2 text-foreground">
          {title}
        </h2>
        <p className="max-w-prose text-caption text-muted-foreground">{definition}</p>
      </header>
      {children}
    </section>
  );
}

/** A big number with a small label; the card heading gives the metric name. */
export function MetricValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      <span className="font-heading text-h2 tabular-nums text-foreground">{value}</span>
    </div>
  );
}

/**
 * A simple CSS bar with its text value. `fraction` is 0-1 (already computed by
 * the server); the bar is clamped for display and hidden from assistive tech
 * because `label` carries the value.
 */
export function BarMeter({
  fraction,
  label,
  className,
}: {
  fraction: number | null;
  label: string;
  className?: string;
}) {
  const width = fraction === null ? 0 : Math.max(0, Math.min(1, fraction)) * 100;

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div aria-hidden="true" className="h-2 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-ink" style={{ width: `${width}%` }} />
      </div>
      <span className="text-caption tabular-nums text-foreground">{label}</span>
    </div>
  );
}
