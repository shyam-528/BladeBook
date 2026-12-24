import { CashUpSummary } from "@/components/admin/money/cash-up-summary";
import { PeakHoursPanel } from "@/components/admin/insights/peak-hours-panel";
import { NoShowPanel, RepeatPanel } from "@/components/admin/insights/rates-panels";
import { RevenuePanel } from "@/components/admin/insights/revenue-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { firstSearchParam } from "@/lib/admin/search-params";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateKeyLong, todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { loadReports } from "@/lib/server/admin-reports";

export const metadata = { title: t("admin.reports.title") };
export const instant = false;

export default async function ReportsPage({ searchParams }: PageProps<"/admin/insights/reports">) {
  const actor = await requireAdminArea("insights");
  const day = firstSearchParam((await searchParams).day) || todayKey(SHOP_TIME_ZONE);
  const result = await loadReports(actor, day);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header>
        <h1 className="font-heading text-h1 sm:text-display">{metadata.title}</h1>
        <p className="mt-2 max-w-prose text-small text-muted-foreground">
          {t("admin.reports.intro")}
        </p>
      </header>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-label">
          {t("admin.reports.day")}
          <Input type="date" name="day" required defaultValue={day} />
        </label>
        <Button type="submit">{t("admin.reports.show")}</Button>
      </form>
      {result.status === "invalid" ? (
        <p role="alert">{t("admin.reports.invalid")}</p>
      ) : result.status !== "ok" ? (
        <ErrorState title={t("admin.reports.error")} description={t("admin.reports.retry")} />
      ) : (
        <>
          {result.cashUp.counts.paymentsCounted ||
          result.cashUp.counts.refundsCounted ||
          result.cashUp.counts.pendingRefundsPaise ||
          result.cashUp.unpaid.length ? (
            <CashUpSummary cashUp={result.cashUp} dayLabel={formatDateKeyLong(day)} />
          ) : (
            <p className="rounded-xl border border-dashed p-4">{t("admin.reports.emptyDay")}</p>
          )}
          <section className="space-y-4 border-t border-border pt-6">
            <h2 className="font-heading text-h2">{t("admin.reports.week")}</h2>
            <p className="text-small">
              {formatDateKeyLong(result.week.from)} – {formatDateKeyLong(result.week.to)}
            </p>
            {!result.week.bookingsCount && !result.week.revenue.hasMoney ? (
              <p>{t("admin.reports.emptyWeek")}</p>
            ) : (
              <div className="grid min-w-0 gap-4 xl:grid-cols-2">
                <div className="rounded-xl border border-border bg-card p-4">
                  <h3 className="font-heading text-h3">{t("admin.reports.bookings")}</h3>
                  <p className="font-heading text-display tabular-nums">
                    {result.week.bookingsCount}
                  </p>
                  <p className="text-small text-muted-foreground">{t("admin.reports.countHint")}</p>
                </div>
                <PeakHoursPanel peakHours={result.week.peakHours} />
                <RepeatPanel repeat={result.week.repeat} />
                <NoShowPanel noShow={result.week.noShow} />
                <div className="min-w-0 xl:col-span-2">
                  <RevenuePanel revenue={result.week.revenue} />
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
