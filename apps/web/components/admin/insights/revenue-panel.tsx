import type { RevenueSummary } from "@/lib/domain/insights";
import { formatDateKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";

import { MetricCard } from "./insights-ui";

/**
 * Revenue card (UX §6.6): captured minus refunded for the range, with a
 * per-day breakdown. The server summed integer paise; this only formats.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";
const amount = "px-3 py-2 text-right align-top text-small tabular-nums text-foreground";

function Total({
  label,
  amountPaise,
  emphasis = false,
}: {
  label: string;
  amountPaise: number;
  emphasis?: boolean;
}) {
  return (
    <div
      className={
        emphasis
          ? "flex flex-col gap-1 rounded-lg border border-ink bg-ink p-3 text-cream"
          : "flex flex-col gap-1 rounded-lg border border-border bg-card p-3 text-card-foreground"
      }
    >
      <dt className="text-caption">{label}</dt>
      <dd className="font-heading text-h3 tabular-nums">{formatPaise(amountPaise)}</dd>
    </div>
  );
}

export function RevenuePanel({ revenue }: { revenue: RevenueSummary }) {
  return (
    <MetricCard
      id="insights-revenue"
      title={t("admin.insights.revenue.title")}
      definition={t("admin.insights.revenue.definition")}
    >
      <dl className="grid gap-2 sm:grid-cols-3">
        <Total label={t("admin.insights.revenue.net")} amountPaise={revenue.netPaise} emphasis />
        <Total label={t("admin.insights.revenue.captured")} amountPaise={revenue.capturedPaise} />
        <Total label={t("admin.insights.revenue.refunded")} amountPaise={revenue.refundedPaise} />
      </dl>

      <p className="text-caption text-muted-foreground">
        {t("admin.insights.revenue.counts", {
          payments: revenue.paymentCount,
          refunds: revenue.refundCount,
        })}
      </p>

      {revenue.hasMoney ? (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full border-collapse">
              <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                {t("admin.insights.revenue.tableCaption")}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.insights.revenue.columns.day")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.insights.revenue.columns.captured")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.insights.revenue.columns.refunded")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.insights.revenue.columns.net")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {revenue.days.map((day) => (
                  <tr key={day.day} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                      {formatDateKey(day.day)}
                    </th>
                    <td className={amount}>{formatPaise(day.capturedPaise)}</td>
                    <td className={amount}>
                      {day.refundedPaise === 0
                        ? formatPaise(0)
                        : `-${formatPaise(day.refundedPaise)}`}
                    </td>
                    <td className={`${amount} font-medium`}>{formatPaise(day.netPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden">
            {revenue.days.map((day) => (
              <li
                key={day.day}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-small font-medium text-foreground">{formatDateKey(day.day)}</p>
                  <p className="text-small font-medium tabular-nums text-foreground">
                    {formatPaise(day.netPaise)}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.insights.revenue.columns.captured")}
                    </dt>
                    <dd className="text-small tabular-nums text-foreground">
                      {formatPaise(day.capturedPaise)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.insights.revenue.columns.refunded")}
                    </dt>
                    <dd className="text-small tabular-nums text-foreground">
                      {formatPaise(day.refundedPaise)}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-small text-muted-foreground">{t("admin.insights.revenue.empty")}</p>
      )}
    </MetricCard>
  );
}
