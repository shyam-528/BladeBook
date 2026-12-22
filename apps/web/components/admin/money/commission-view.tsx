import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDateKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { CommissionView } from "@/lib/server/admin-money";

/**
 * Commission tab (docs/UX-JOURNEYS.md §6.5, owner only): the stored rules and
 * the commission computed per barber for the period.
 *
 * Nothing is invented: a rule with a null staff or service id is shown as
 * "All barbers"/"All services", and the rule-precedence assumption is stated
 * on the screen because the schema does not define one.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";

function percentLabel(value: number | string): string {
  const parsed = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(parsed)) {
    return String(value);
  }

  return `${parsed.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
}

export function CommissionView({ view }: { view: CommissionView }) {
  return (
    <section aria-labelledby="money-commission-title" className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h2 id="money-commission-title" className="font-heading text-h2 text-foreground">
          {t("admin.money.commission.title")}
        </h2>
        <p className="text-small text-muted-foreground">
          {t("admin.money.commission.caption", { from: view.from, to: view.to })}
        </p>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.money.commission.intro")}
        </p>
      </header>

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.commission.rulesTitle")}
        </h3>

        {view.rules.length === 0 ? (
          <EmptyState title={t("admin.money.commission.rulesEmpty")} />
        ) : (
          <ul className="flex flex-col gap-3">
            {view.rules.map((rule) => (
              <li
                key={rule.id}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-heading text-h3 text-foreground">
                    {percentLabel(rule.commissionPercent)}
                  </p>
                  <Badge variant={rule.isActive ? "brass" : "muted"}>
                    {rule.isActive
                      ? t("admin.money.commission.active")
                      : t("admin.money.commission.inactive")}
                  </Badge>
                </div>
                <dl className="grid grid-cols-1 gap-2 text-small min-[400px]:grid-cols-2">
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.money.commission.columns.staff")}
                    </dt>
                    <dd className="text-foreground">
                      {rule.staffName ?? t("admin.money.commission.allStaff")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.money.commission.columns.service")}
                    </dt>
                    <dd className="text-foreground">
                      {rule.serviceName ?? t("admin.money.commission.allServices")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.money.commission.columns.from")}
                    </dt>
                    <dd className="text-foreground">{formatDateKey(rule.effectiveFrom)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted-foreground">
                      {t("admin.money.commission.columns.to")}
                    </dt>
                    <dd className="text-foreground">
                      {rule.effectiveTo === null
                        ? t("admin.money.commission.openEnded")
                        : formatDateKey(rule.effectiveTo)}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}

        <p className="max-w-prose rounded-lg border border-border bg-muted px-4 py-3 text-caption text-muted-foreground">
          <strong className="font-medium text-foreground">
            {t("admin.money.commission.assumptionTitle")}:
          </strong>{" "}
          {t("admin.money.commission.assumptionNote")}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.commission.computedTitle")}
        </h3>

        {view.rows.length === 0 ? (
          <EmptyState title={t("admin.money.commission.computedEmpty")} />
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 text-card-foreground">
                <dt className="text-caption text-muted-foreground">
                  {t("admin.money.commission.columns.base")}
                </dt>
                <dd className="font-heading text-h3 tabular-nums text-foreground">
                  {formatPaise(view.totalBasePaise)}
                </dd>
              </div>
              <div className="flex flex-col gap-1 rounded-xl border border-ink bg-ink p-4 text-cream">
                <dt className="text-caption">{t("admin.money.commission.columns.commission")}</dt>
                <dd className="font-heading text-h3 tabular-nums">
                  {formatPaise(view.totalCommissionPaise)}
                </dd>
              </div>
            </dl>

            {view.linesWithoutRule === 0 ? null : (
              <p role="status" className="text-caption text-destructive">
                {t("admin.money.commission.unmatchedWarning", {
                  count: view.linesWithoutRule,
                })}
              </p>
            )}

            <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
              <table className="w-full border-collapse">
                <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                  {t("admin.money.commission.computedCaption")}
                </caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={head}>
                      {t("admin.money.commission.columns.staff")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.commission.columns.base")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.commission.columns.commission")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.commission.columns.lines")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.commission.columns.unmatched")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((row) => (
                    <tr key={row.staffId} className="border-b border-border last:border-0">
                      <th scope="row" className={`${cell} font-normal`}>
                        {row.staffName ?? row.staffId}
                      </th>
                      <td className={`${cell} text-right tabular-nums`}>
                        {formatPaise(row.basePaise)}
                      </td>
                      <td className={`${cell} text-right font-medium tabular-nums`}>
                        {formatPaise(row.commissionPaise)}
                      </td>
                      <td className={`${cell} text-right tabular-nums`}>{row.lines}</td>
                      <td className={`${cell} text-right tabular-nums`}>{row.linesWithoutRule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col gap-3 md:hidden">
              {view.rows.map((row) => (
                <li
                  key={row.staffId}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-small font-medium text-foreground">
                      {row.staffName ?? row.staffId}
                    </p>
                    <p className="text-small font-medium tabular-nums text-foreground">
                      {formatPaise(row.commissionPaise)}
                    </p>
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {t("admin.money.commission.columns.base")}: {formatPaise(row.basePaise)} ·{" "}
                    {t("admin.money.commission.columns.lines")}: {row.lines} ·{" "}
                    {t("admin.money.commission.columns.unmatched")}: {row.linesWithoutRule}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
