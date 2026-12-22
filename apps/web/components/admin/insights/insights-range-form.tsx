import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  INSIGHTS_PRESETS,
  MAX_INSIGHTS_RANGE_DAYS,
  presetHref,
  type InsightsRange,
} from "@/lib/admin/insights";
import { dayKeysBetween } from "@/lib/domain/insights";
import { formatDateKey } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/messages";
import { cn } from "@/lib/utils";

/**
 * Range picker for Insights (UX §6.6): three quick ranges and a custom
 * From/To form. A plain GET form - the range is a URL parameter parsed on the
 * server, and the browser never computes a metric from it.
 */
export function InsightsRangeForm({ range }: { range: InsightsRange }) {
  const days = dayKeysBetween(range.from, range.to).length;

  return (
    <section
      aria-labelledby="insights-range-title"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-card-foreground"
    >
      <h2 id="insights-range-title" className="font-heading text-h3 text-foreground">
        {t("admin.insights.range.label")}
      </h2>

      <nav aria-label={t("admin.insights.range.presetsLabel")}>
        <ul className="flex flex-wrap gap-2">
          {INSIGHTS_PRESETS.map((preset) => (
            <li key={preset}>
              <Link
                href={presetHref(preset)}
                aria-current={range.preset === preset ? "true" : undefined}
                className={cn(
                  "flex min-h-touch items-center rounded-lg border px-4 text-small font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  range.preset === preset
                    ? "border-ink bg-ink text-cream"
                    : "border-border bg-card text-foreground hover:bg-muted",
                )}
              >
                {t(`admin.insights.range.preset${preset}` as MessageKey)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <form
        method="get"
        action="/admin/insights"
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="flex flex-col gap-2 sm:max-w-xs sm:flex-1">
          <Label htmlFor="insights-from">{t("admin.insights.range.from")}</Label>
          <Input id="insights-from" name="from" type="date" defaultValue={range.from} />
        </div>
        <div className="flex flex-col gap-2 sm:max-w-xs sm:flex-1">
          <Label htmlFor="insights-to">{t("admin.insights.range.to")}</Label>
          <Input id="insights-to" name="to" type="date" defaultValue={range.to} />
        </div>
        <Button type="submit" variant="secondary" className="sm:w-auto">
          {t("admin.insights.range.apply")}
        </Button>
      </form>

      <div className="flex flex-col gap-1">
        <p className="text-caption text-muted-foreground">
          {t("admin.insights.range.hint", { max: MAX_INSIGHTS_RANGE_DAYS })}
        </p>
        <p className="text-caption text-muted-foreground">{t("admin.insights.range.zoneNote")}</p>
      </div>

      {range.problem === null ? null : (
        <p role="alert" className="text-caption text-destructive">
          {range.problem === "invalid"
            ? t("admin.insights.range.invalid")
            : range.problem === "order"
              ? t("admin.insights.range.order")
              : t("admin.insights.range.tooLong", { max: MAX_INSIGHTS_RANGE_DAYS })}
        </p>
      )}

      <p role="status" className="text-small text-foreground">
        {t("admin.insights.range.showing", {
          from: formatDateKey(range.from),
          to: formatDateKey(range.to),
          days: t("admin.insights.range.dayCount", { days }),
        })}
      </p>
    </section>
  );
}
