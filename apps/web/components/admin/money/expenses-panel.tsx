import { EmptyState } from "@/components/ui/empty-state";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { ExpenseDayView } from "@/lib/server/admin-money";

import { ExpenseForm } from "./expense-form";

/**
 * Expenses tab (docs/UX-JOURNEYS.md §6.5): the day's audited expenses and,
 * for the owner, the record form. Amounts are integer paise from the server.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";

export function ExpensesPanel({ view, dayLabel }: { view: ExpenseDayView; dayLabel: string }) {
  return (
    <section aria-labelledby="money-expenses-title" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 id="money-expenses-title" className="font-heading text-h2 text-foreground">
          {t("admin.money.expenses.title")}
        </h2>
        <p className="text-small text-muted-foreground">
          {t("admin.money.expenses.caption", { date: dayLabel })}
        </p>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.money.expenses.intro")}
        </p>
      </header>

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.expenses.listTitle")}
        </h3>

        {view.rows.length === 0 ? (
          <EmptyState
            title={t("admin.money.expenses.emptyTitle")}
            description={t("admin.money.expenses.emptyDescription")}
          />
        ) : (
          <>
            <p role="status" className="text-caption text-muted-foreground">
              {view.rows.length === 1
                ? t("admin.money.expenses.countOne")
                : t("admin.money.expenses.count", { count: view.rows.length })}{" "}
              · {t("admin.money.expenses.total", { amount: formatPaise(view.totalPaise) })}
            </p>

            <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
              <table className="w-full border-collapse">
                <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                  {t("admin.money.expenses.caption", { date: dayLabel })}
                </caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={head}>
                      {t("admin.money.expenses.columns.date")}
                    </th>
                    <th scope="col" className={head}>
                      {t("admin.money.expenses.columns.category")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.expenses.columns.amount")}
                    </th>
                    <th scope="col" className={head}>
                      {t("admin.money.expenses.columns.note")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((row) => (
                    <tr key={row.id} className="border-b border-border last:border-0">
                      <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                        {formatDateInZone(row.spentAt, SHOP_TIME_ZONE)}
                      </th>
                      <td className={cell}>{row.category}</td>
                      <td className={`${cell} text-right whitespace-nowrap tabular-nums`}>
                        {formatPaise(row.amountPaise)}
                      </td>
                      <td className={cell}>{row.note ?? t("admin.money.expenses.noNote")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col gap-3 md:hidden">
              {view.rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-small font-medium text-foreground">{row.category}</p>
                    <p className="text-small font-medium tabular-nums text-foreground">
                      {formatPaise(row.amountPaise)}
                    </p>
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {formatDateInZone(row.spentAt, SHOP_TIME_ZONE)}
                  </p>
                  <p className="text-small text-foreground">
                    {row.note ?? t("admin.money.expenses.noNote")}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {t("admin.money.expenses.columns.recorded")}:{" "}
                    {formatDateInZone(row.createdAt, SHOP_TIME_ZONE)}{" "}
                    {formatTimeInZone(row.createdAt, SHOP_TIME_ZONE)}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {view.canCreate ? <ExpenseForm day={view.day} /> : null}
    </section>
  );
}
