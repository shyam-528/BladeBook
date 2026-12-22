import type { PeakHoursSummary } from "@/lib/domain/insights";
import { t } from "@/lib/messages";

import { BarMeter, MetricCard } from "./insights-ui";

/**
 * Peak-hours card (UX §6.6): appointments per shop-local hour, busiest first.
 * Counts are server-side; the meter only scales a count that is also written
 * as text.
 */

/** "09:00–10:00": a 24-hour label, unambiguous without a locale. */
export function hourRange(hour: number): string {
  const from = `${String(hour).padStart(2, "0")}:00`;
  const to = `${String((hour + 1) % 24).padStart(2, "0")}:00`;

  return t("admin.insights.peak.hourRange", { from, to });
}

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";

export function PeakHoursPanel({ peakHours }: { peakHours: PeakHoursSummary }) {
  const max = Math.max(1, peakHours.maxCount);

  return (
    <MetricCard
      id="insights-peak"
      title={t("admin.insights.peak.title")}
      definition={t("admin.insights.peak.definition")}
    >
      {peakHours.rows.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("admin.insights.peak.empty")}</p>
      ) : (
        <>
          <p className="text-small text-foreground">
            {t("admin.insights.peak.busiest", {
              hours: peakHours.busiest
                .map((row) =>
                  t("admin.insights.peak.busiestItem", {
                    hour: hourRange(row.hour),
                    count: row.count,
                  }),
                )
                .join(", "),
            })}
          </p>

          <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full border-collapse">
              <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                {t("admin.insights.peak.tableCaption")}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.insights.peak.columns.hour")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.insights.peak.columns.appointments")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {peakHours.rows.map((row) => (
                  <tr key={row.hour} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                      {hourRange(row.hour)}
                    </th>
                    <td className={cell}>
                      <BarMeter fraction={row.count / max} label={String(row.count)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden">
            {peakHours.rows.map((row) => (
              <li
                key={row.hour}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground"
              >
                <span className="text-small text-foreground">{hourRange(row.hour)}</span>
                <BarMeter fraction={row.count / max} label={String(row.count)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </MetricCard>
  );
}
