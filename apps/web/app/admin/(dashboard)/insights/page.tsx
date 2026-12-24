import type { Metadata } from "next";
import Link from "next/link";

import { InsightsRangeForm } from "@/components/admin/insights/insights-range-form";
import { PeakHoursPanel } from "@/components/admin/insights/peak-hours-panel";
import { NoShowPanel, RepeatPanel } from "@/components/admin/insights/rates-panels";
import { RevenuePanel } from "@/components/admin/insights/revenue-panel";
import { UtilisationPanel } from "@/components/admin/insights/utilisation-panel";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { parseInsightsRange, rangeHref } from "@/lib/admin/insights";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { loadInsights } from "@/lib/server/admin-insights";
import type { ServiceError } from "@/lib/server/errors";

export const metadata: Metadata = {
  title: t("admin.nav.insights"),
};

export const instant = false;

function insightsError(error: ServiceError, retryHref: string) {
  const forbidden = error.code === "FORBIDDEN";

  return (
    <ErrorState
      title={
        forbidden
          ? t("admin.insights.states.forbiddenTitle")
          : t("admin.insights.states.errorTitle")
      }
      description={
        forbidden
          ? t("admin.insights.states.forbiddenDescription")
          : t("admin.insights.states.errorDescription")
      }
      action={
        forbidden ? undefined : (
          <Button asChild variant="outline">
            <Link href={retryHref}>{t("admin.insights.states.retry")}</Link>
          </Button>
        )
      }
    />
  );
}

/**
 * Insights (docs/UX-JOURNEYS.md §6.6, docs/SPEC.md §10): revenue, chair
 * utilisation, repeat rate, no-show rate and peak hours for a shop-day range.
 * Owner only; the guard decides the role and the service re-checks it.
 *
 * Every number is computed on the server (lib/server/admin-insights.ts) from
 * real rows. Nothing here invents a statistic: a metric without a denominator
 * shows an empty state, never a zero-filled chart.
 */
export default async function AdminInsightsPage({ searchParams }: PageProps<"/admin/insights">) {
  const actor = await requireAdminArea("insights");
  const params = await searchParams;
  const today = todayKey(SHOP_TIME_ZONE);
  const range = parseInsightsRange(params, today);
  const result = await loadInsights(actor, range.from, range.to);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.insights.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">{t("admin.insights.intro")}</p>
        <Button asChild variant="outline" className="self-start">
          <Link href="/admin/insights/reports">{t("admin.reports.title")}</Link>
        </Button>
      </header>

      <InsightsRangeForm range={range} />

      {result.status === "error" ? (
        insightsError(result.error, rangeHref(range))
      ) : !result.data.hasAnyData ? (
        <EmptyState
          title={t("admin.insights.states.emptyTitle")}
          description={t("admin.insights.states.emptyDescription")}
        />
      ) : (
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          <RevenuePanel revenue={result.data.revenue} />
          <UtilisationPanel utilisation={result.data.utilisation} />
          <RepeatPanel repeat={result.data.repeat} />
          <NoShowPanel noShow={result.data.noShow} />
          <div className="min-w-0 xl:col-span-2">
            <PeakHoursPanel peakHours={result.data.peakHours} />
          </div>
        </div>
      )}
    </div>
  );
}
