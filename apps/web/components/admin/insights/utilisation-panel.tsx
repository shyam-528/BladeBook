import type { ChairUtilisationSummary } from "@/lib/domain/insights";
import { t } from "@/lib/messages";

import { BarMeter, formatPercent, MetricCard, MetricValue } from "./insights-ui";

/**
 * Chair utilisation card (UX §6.6): booked service minutes over available
 * working minutes, overall and per barber, with the formula and the 100 % cap
 * explained. The server decided every number.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";
const numeric = "px-3 py-2 text-right align-top text-small tabular-nums text-foreground";

function minutes(value: number): string {
  return t("admin.insights.utilisation.minutes", { minutes: value });
}

function UtilisationCell({ percent }: { percent: number | null }) {
  if (percent === null) {
    return (
      <span className="text-caption text-muted-foreground">
        {t("admin.insights.utilisation.noHours")}
      </span>
    );
  }

  return <BarMeter fraction={percent / 100} label={formatPercent(percent)} />;
}

export function UtilisationPanel({ utilisation }: { utilisation: ChairUtilisationSummary }) {
  const { overall, rows } = utilisation;

  return (
    <MetricCard
      id="insights-utilisation"
      title={t("admin.insights.utilisation.title")}
      definition={t("admin.insights.utilisation.definition")}
    >
      <div className="flex flex-col gap-2">
        <MetricValue
          label={t("admin.insights.utilisation.overall")}
          value={formatPercent(overall.percent)}
        />
        <BarMeter
          fraction={overall.percent === null ? null : overall.percent / 100}
          label={`${minutes(overall.bookedMinutes)} / ${minutes(overall.availableMinutes)}`}
        />
        <p className="text-caption text-muted-foreground">
          {t("admin.insights.utilisation.formula")}
        </p>
      </div>

      {overall.capped ? (
        <p role="status" className="text-caption text-foreground">
          {t("admin.insights.utilisation.capped", {
            raw: formatPercent(overall.rawPercent),
          })}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("admin.insights.utilisation.empty")}</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full border-collapse">
              <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                {t("admin.insights.utilisation.tableCaption")}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.insights.utilisation.columns.barber")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.insights.utilisation.columns.booked")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.insights.utilisation.columns.available")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.insights.utilisation.columns.utilisation")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.staffId} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal`}>
                      {row.displayName}
                    </th>
                    <td className={numeric}>{minutes(row.bookedMinutes)}</td>
                    <td className={numeric}>{minutes(row.availableMinutes)}</td>
                    <td className={cell}>
                      <UtilisationCell percent={row.percent} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden">
            {rows.map((row) => (
              <li
                key={row.staffId}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground"
              >
                <p className="text-small font-medium text-foreground">{row.displayName}</p>
                <dl className="grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.insights.utilisation.columns.booked")}
                    </dt>
                    <dd className="text-small tabular-nums text-foreground">
                      {minutes(row.bookedMinutes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.insights.utilisation.columns.available")}
                    </dt>
                    <dd className="text-small tabular-nums text-foreground">
                      {minutes(row.availableMinutes)}
                    </dd>
                  </div>
                </dl>
                <UtilisationCell percent={row.percent} />
              </li>
            ))}
          </ul>
        </>
      )}
    </MetricCard>
  );
}
