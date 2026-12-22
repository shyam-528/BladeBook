import { type NoShowRateSummary, type RepeatRateSummary } from "@/lib/domain/insights";
import { t } from "@/lib/messages";

import { formatPercent, MetricCard, MetricValue } from "./insights-ui";

/** Repeat-rate card (UX §6.6). The definition is always visible, not a tooltip. */
export function RepeatPanel({ repeat }: { repeat: RepeatRateSummary }) {
  return (
    <MetricCard
      id="insights-repeat"
      title={t("admin.insights.repeat.title")}
      definition={t("admin.insights.repeat.definition")}
    >
      <MetricValue
        label={t("admin.insights.repeat.formula")}
        value={formatPercent(repeat.percent)}
      />
      {repeat.percent === null ? (
        <p className="text-small text-muted-foreground">{t("admin.insights.repeat.empty")}</p>
      ) : (
        <p className="text-small text-foreground">
          {t("admin.insights.repeat.detail", {
            repeat: repeat.repeatCustomers,
            visiting: repeat.visitingCustomers,
            visits: repeat.completedVisits,
          })}
        </p>
      )}
    </MetricCard>
  );
}

/** No-show-rate card (UX §6.6), with exactly what is counted in the denominator. */
export function NoShowPanel({ noShow }: { noShow: NoShowRateSummary }) {
  return (
    <MetricCard
      id="insights-no-show"
      title={t("admin.insights.noShow.title")}
      definition={t("admin.insights.noShow.definition", {
        window: noShow.windowMinutes,
      })}
    >
      <MetricValue
        label={t("admin.insights.noShow.formula")}
        value={formatPercent(noShow.percent)}
      />
      {noShow.percent === null ? (
        <p className="text-small text-muted-foreground">{t("admin.insights.noShow.empty")}</p>
      ) : (
        <p className="text-small text-foreground">
          {t("admin.insights.noShow.detail", {
            noShows: noShow.noShows,
            completed: noShow.completed,
            late: noShow.cancelledLate,
          })}
        </p>
      )}
      {noShow.cancelledEarly > 0 || noShow.cancelledUnknown > 0 ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.insights.noShow.excluded", {
            early: noShow.cancelledEarly,
            unknown: noShow.cancelledUnknown,
          })}
        </p>
      ) : null}
    </MetricCard>
  );
}
