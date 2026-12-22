import { EmptyState } from "@/components/ui/empty-state";
import { CASH_UP_METHODS, type MethodBucket } from "@/lib/domain/cashup";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { CashUpView } from "@/lib/server/admin-money";

import { appointmentStatusLabel, methodLabel } from "./status";

/**
 * A14 daily cash-up summary (docs/SPEC.md §7 A14, UX §6.5): received,
 * refunded and net totals by method and barber, plus the unpaid list.
 *
 * Every number arrives already summed as integer paise by the server
 * (lib/domain/cashup.ts); this component only formats them. Closing or
 * reopening the day is not built: there is no cash-up lock table yet.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";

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
          ? "flex flex-col gap-1 rounded-xl border border-ink bg-ink p-4 text-cream"
          : "flex flex-col gap-1 rounded-xl border border-border bg-card p-4 text-card-foreground"
      }
    >
      <dt className="text-caption">{label}</dt>
      <dd className="font-heading text-h3 tabular-nums">{formatPaise(amountPaise)}</dd>
    </div>
  );
}

/** Buckets worth showing: cash/UPI/card always, other/unknown only with money. */
function visibleMethods(byMethod: CashUpView["byMethod"]): MethodBucket[] {
  const nonZero = new Set(
    byMethod
      .filter((row) => row.capturedPaise !== 0 || row.refundedPaise !== 0)
      .map((row) => row.method),
  );

  return CASH_UP_METHODS.filter(
    (method) => method === "cash" || method === "upi" || method === "card" || nonZero.has(method),
  );
}

export function CashUpSummary({ cashUp, dayLabel }: { cashUp: CashUpView; dayLabel: string }) {
  const methods = visibleMethods(cashUp.byMethod);
  const methodByKey = new Map(cashUp.byMethod.map((row) => [row.method, row] as const));

  return (
    <section aria-labelledby="money-cashup-title" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 id="money-cashup-title" className="font-heading text-h2 text-foreground">
          {t("admin.money.cashup.title")}
        </h2>
        <p className="text-small text-muted-foreground">
          {t("admin.money.cashup.caption", { date: dayLabel })}
        </p>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.money.cashup.intro")}
        </p>
      </header>

      <dl className="grid gap-3 sm:grid-cols-3">
        <Total label={t("admin.money.cashup.captured")} amountPaise={cashUp.capturedPaise} />
        <Total label={t("admin.money.cashup.refunded")} amountPaise={cashUp.refundedPaise} />
        <Total label={t("admin.money.cashup.net")} amountPaise={cashUp.netPaise} emphasis />
      </dl>

      {cashUp.counts.pendingRefundsPaise > 0 ? (
        <p className="text-caption text-muted-foreground">
          {t("admin.money.cashup.pendingRefunds", {
            amount: formatPaise(cashUp.counts.pendingRefundsPaise),
          })}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.cashup.methodTitle")}
        </h3>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full border-collapse">
            <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
              {t("admin.money.cashup.methodCaption")}
            </caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>
                  {t("admin.money.cashup.columns.method")}
                </th>
                <th scope="col" className={`${head} text-right`}>
                  {t("admin.money.cashup.columns.captured")}
                </th>
                <th scope="col" className={`${head} text-right`}>
                  {t("admin.money.cashup.columns.refunded")}
                </th>
                <th scope="col" className={`${head} text-right`}>
                  {t("admin.money.cashup.columns.net")}
                </th>
              </tr>
            </thead>
            <tbody>
              {methods.map((method) => {
                const row = methodByKey.get(method);

                return (
                  <tr key={method} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal`}>
                      {methodLabel(method)}
                    </th>
                    <td className={`${cell} text-right tabular-nums`}>
                      {formatPaise(row?.capturedPaise ?? 0)}
                    </td>
                    <td className={`${cell} text-right tabular-nums`}>
                      {row === undefined || row.refundedPaise === 0
                        ? formatPaise(0)
                        : `-${formatPaise(row.refundedPaise)}`}
                    </td>
                    <td className={`${cell} text-right font-medium tabular-nums`}>
                      {formatPaise(row?.netPaise ?? 0)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-caption text-muted-foreground">{t("admin.money.cashup.methodNote")}</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.cashup.staffTitle")}
        </h3>
        {cashUp.byStaff.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border bg-muted px-4 py-6 text-center text-small text-muted-foreground">
            {t("admin.money.cashup.staffEmpty")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full border-collapse">
              <caption className="px-3 pt-3 text-left text-caption text-muted-foreground">
                {t("admin.money.cashup.staffCaption")}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.money.cashup.columns.barber")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.money.cashup.columns.captured")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.money.cashup.columns.refunded")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.money.cashup.columns.net")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {cashUp.byStaff.map((row) => (
                  <tr
                    key={row.staffId ?? "unassigned"}
                    className="border-b border-border last:border-0"
                  >
                    <th scope="row" className={`${cell} font-normal`}>
                      {row.staffName ?? t("admin.money.cashup.unassigned")}
                    </th>
                    <td className={`${cell} text-right tabular-nums`}>
                      {formatPaise(row.capturedPaise)}
                    </td>
                    <td className={`${cell} text-right tabular-nums`}>
                      {row.refundedPaise === 0
                        ? formatPaise(0)
                        : `-${formatPaise(row.refundedPaise)}`}
                    </td>
                    <td className={`${cell} text-right font-medium tabular-nums`}>
                      {formatPaise(row.netPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-heading text-h3 text-foreground">
          {t("admin.money.cashup.unpaidTitle")}
        </h3>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.money.cashup.unpaidIntro")}
        </p>

        {cashUp.unpaid.length === 0 ? (
          <EmptyState title={t("admin.money.cashup.unpaidEmpty")} />
        ) : (
          <>
            <p role="status" className="text-caption text-muted-foreground">
              {cashUp.unpaid.length === 1
                ? t("admin.money.cashup.unpaidCountOne")
                : t("admin.money.cashup.unpaidCount", { count: cashUp.unpaid.length })}
            </p>

            <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
              <table className="w-full border-collapse">
                <caption className="sr-only">{t("admin.money.cashup.unpaidCaption")}</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={head}>
                      {t("admin.money.cashup.columns.time")}
                    </th>
                    <th scope="col" className={head}>
                      {t("admin.money.cashup.columns.customer")}
                    </th>
                    <th scope="col" className={head}>
                      {t("admin.money.cashup.columns.barber")}
                    </th>
                    <th scope="col" className={head}>
                      {t("admin.money.cashup.columns.status")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.cashup.columns.price")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.cashup.columns.paid")}
                    </th>
                    <th scope="col" className={`${head} text-right`}>
                      {t("admin.money.cashup.columns.balance")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cashUp.unpaid.map((row) => (
                    <tr key={row.appointmentId} className="border-b border-border last:border-0">
                      <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                        {formatTimeInZone(row.startsAt, SHOP_TIME_ZONE)}
                      </th>
                      <td className={cell}>
                        {row.customerName ?? t("admin.money.payments.unknownCustomer")}
                        {row.mobileMasked === null ? null : (
                          <span className="block text-caption text-muted-foreground">
                            {row.mobileMasked}
                          </span>
                        )}
                      </td>
                      <td className={cell}>
                        {row.barberName ?? t("admin.money.payments.unknownBarber")}
                      </td>
                      <td className={cell}>{appointmentStatusLabel(row.status)}</td>
                      <td className={`${cell} text-right tabular-nums`}>
                        {formatPaise(row.pricePaise)}
                      </td>
                      <td className={`${cell} text-right tabular-nums`}>
                        {formatPaise(row.paidPaise)}
                      </td>
                      <td className={`${cell} text-right font-medium tabular-nums`}>
                        {formatPaise(row.balancePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col gap-3 md:hidden">
              {cashUp.unpaid.map((row) => (
                <li
                  key={row.appointmentId}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-small font-medium text-foreground">
                      {formatTimeInZone(row.startsAt, SHOP_TIME_ZONE)}
                    </p>
                    <p className="text-small font-medium tabular-nums text-foreground">
                      {t("admin.money.cashup.columns.balance")}: {formatPaise(row.balancePaise)}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <dt className="text-caption text-muted-foreground">
                        {t("admin.money.cashup.columns.customer")}
                      </dt>
                      <dd className="text-small break-words text-foreground">
                        {row.customerName ?? t("admin.money.payments.unknownCustomer")}
                        {row.mobileMasked === null ? null : ` · ${row.mobileMasked}`}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-caption text-muted-foreground">
                        {t("admin.money.cashup.columns.barber")}
                      </dt>
                      <dd className="text-small break-words text-foreground">
                        {row.barberName ?? t("admin.money.payments.unknownBarber")}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-caption text-muted-foreground">
                        {t("admin.money.cashup.columns.status")}
                      </dt>
                      <dd className="text-small text-foreground">
                        {appointmentStatusLabel(row.status)}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-caption text-muted-foreground">
                        {t("admin.money.cashup.columns.price")}
                      </dt>
                      <dd className="text-small tabular-nums text-foreground">
                        {formatPaise(row.pricePaise)} · {t("admin.money.cashup.columns.paid")}{" "}
                        {formatPaise(row.paidPaise)}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
