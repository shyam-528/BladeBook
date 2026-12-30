import { EmptyState } from "@/components/ui/empty-state";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatTimeInZone, localDateKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { MoneyPaymentView, MoneyRefundView } from "@/lib/server/admin-money";

import {
  MoneyStatusBadge,
  methodLabel,
  paymentStatusView,
  purposeLabel,
  refundStatusView,
} from "./status";

/**
 * Payments and refunds of one shop day (docs/UX-JOURNEYS.md §6.5).
 *
 * A real table with a caption and column headers on wide screens; under 768 px
 * the same rows become a card list (UX §7.2 "Admin table: card view"). Status is
 * always a text badge with an icon. The server already masked the mobile.
 */

const cell = "px-3 py-2 text-left align-top text-small text-foreground";
const head = "px-3 py-2 text-left text-caption font-medium text-muted-foreground";

function Field({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{term}</dt>
      <dd className="text-small break-words text-foreground">{children}</dd>
    </div>
  );
}

/** A UUID shortened for a table: the full id stays in the database and URL. */
function appointmentRef(id: string | null): string {
  return id === null ? t("admin.money.payments.noAppointment") : id.slice(0, 8);
}

export function PaymentsTable({
  payments,
  dayLabel,
  history = false,
}: {
  payments: readonly MoneyPaymentView[];
  dayLabel: string;
  history?: boolean;
}) {
  return (
    <section aria-labelledby="money-payments-title" className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h2 id="money-payments-title" className="font-heading text-h2 text-foreground">
          {history ? t("admin.money.ledger.all") : t("admin.money.payments.title")}
        </h2>
        <p className="text-small text-muted-foreground">
          {history
            ? t("admin.money.ledger.records")
            : t("admin.money.payments.caption", { date: dayLabel })}
        </p>
      </header>

      {payments.length === 0 ? (
        <EmptyState
          title={history ? t("admin.money.ledger.empty") : t("admin.money.payments.emptyTitle")}
          description={t("admin.money.payments.emptyDescription")}
        />
      ) : (
        <>
          <p role="status" className="text-caption text-muted-foreground">
            {payments.length === 1
              ? t("admin.money.payments.countOne")
              : t("admin.money.payments.count", { count: payments.length })}
          </p>

          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full border-collapse">
              <caption className="sr-only">
                {history
                  ? t("admin.money.ledger.records")
                  : t("admin.money.payments.caption", { date: dayLabel })}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.time")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.customer")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.barber")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.appointment")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.method")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.status")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.money.payments.columns.amount")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.purpose")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.ledger.source")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                      {history && (
                        <span className="block text-caption text-muted-foreground">
                          {localDateKey(payment.occurredAt, SHOP_TIME_ZONE)}
                        </span>
                      )}
                      {formatTimeInZone(payment.occurredAt, SHOP_TIME_ZONE)}
                    </th>
                    <td className={cell}>
                      {payment.customerName ?? t("admin.money.payments.unknownCustomer")}
                      {payment.mobileMasked === null ? null : (
                        <span className="block text-caption text-muted-foreground">
                          {payment.mobileMasked}
                        </span>
                      )}
                    </td>
                    <td className={cell}>
                      {payment.barberName ?? t("admin.money.payments.unknownBarber")}
                    </td>
                    <td className={`${cell} font-mono text-caption`}>
                      {appointmentRef(payment.appointmentId)}
                    </td>
                    <td className={cell}>{methodLabel(payment.method)}</td>
                    <td className={cell}>
                      <MoneyStatusBadge view={paymentStatusView(payment.status)} />
                    </td>
                    <td className={`${cell} text-right whitespace-nowrap tabular-nums`}>
                      {formatPaise(payment.amountPaise)}
                    </td>
                    <td className={cell}>{purposeLabel(payment.purpose)}</td>
                    <td className={`${cell} text-caption text-muted-foreground`}>
                      {payment.collectedBy ??
                        payment.providerRef ??
                        t("admin.money.payments.noProvider")}
                      {payment.providerStatus === null ? null : (
                        <span className="block">{payment.providerStatus}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-3 md:hidden">
            {payments.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-small font-medium text-foreground">
                    {history && (
                      <span className="block text-caption text-muted-foreground">
                        {localDateKey(payment.occurredAt, SHOP_TIME_ZONE)}
                      </span>
                    )}
                    {formatTimeInZone(payment.occurredAt, SHOP_TIME_ZONE)}
                  </p>
                  <p className="text-small font-medium tabular-nums text-foreground">
                    {formatPaise(payment.amountPaise)}
                  </p>
                </div>
                <MoneyStatusBadge view={paymentStatusView(payment.status)} />
                <dl className="grid grid-cols-2 gap-2">
                  <Field term={t("admin.money.payments.columns.customer")}>
                    {payment.customerName ?? t("admin.money.payments.unknownCustomer")}
                    {payment.mobileMasked === null ? null : ` · ${payment.mobileMasked}`}
                  </Field>
                  <Field term={t("admin.money.payments.columns.barber")}>
                    {payment.barberName ?? t("admin.money.payments.unknownBarber")}
                  </Field>
                  <Field term={t("admin.money.payments.columns.appointment")}>
                    {appointmentRef(payment.appointmentId)}
                  </Field>
                  <Field term={t("admin.money.payments.columns.method")}>
                    {methodLabel(payment.method)}
                  </Field>
                  <Field term={t("admin.money.payments.columns.purpose")}>
                    {purposeLabel(payment.purpose)}
                  </Field>
                  <Field term={t("admin.money.ledger.source")}>
                    {payment.collectedBy ??
                      payment.providerRef ??
                      t("admin.money.payments.noProvider")}
                  </Field>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function RefundsTable({
  refunds,
  dayLabel,
}: {
  refunds: readonly MoneyRefundView[];
  dayLabel: string;
}) {
  return (
    <section aria-labelledby="money-refunds-title" className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h2 id="money-refunds-title" className="font-heading text-h2 text-foreground">
          {t("admin.money.refunds.title")}
        </h2>
        <p className="text-small text-muted-foreground">
          {t("admin.money.refunds.caption", { date: dayLabel })}
        </p>
      </header>

      {refunds.length === 0 ? (
        <EmptyState
          title={t("admin.money.refunds.emptyTitle")}
          description={t("admin.money.refunds.emptyDescription")}
        />
      ) : (
        <>
          <p role="status" className="text-caption text-muted-foreground">
            {refunds.length === 1
              ? t("admin.money.refunds.countOne")
              : t("admin.money.refunds.count", { count: refunds.length })}
          </p>

          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full border-collapse">
              <caption className="sr-only">
                {t("admin.money.refunds.caption", { date: dayLabel })}
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.time")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.customer")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.payment")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.payments.columns.appointment")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.method")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.status")}
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    {t("admin.money.refunds.columns.amount")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.provider")}
                  </th>
                  <th scope="col" className={head}>
                    {t("admin.money.refunds.columns.reason")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((refund) => (
                  <tr key={refund.id} className="border-b border-border last:border-0">
                    <th scope="row" className={`${cell} font-normal whitespace-nowrap`}>
                      {formatTimeInZone(refund.occurredAt, SHOP_TIME_ZONE)}
                    </th>
                    <td className={cell}>
                      {refund.customerName ?? t("admin.money.payments.unknownCustomer")}
                      <span className="block text-caption text-muted-foreground">
                        {refund.barberName ?? t("admin.money.payments.unknownBarber")}
                      </span>
                    </td>
                    <td className={`${cell} font-mono text-caption`}>{refund.paymentId}</td>
                    <td className={`${cell} font-mono text-caption`}>
                      {appointmentRef(refund.appointmentId)}
                    </td>
                    <td className={cell}>{methodLabel(refund.method)}</td>
                    <td className={cell}>
                      <MoneyStatusBadge view={refundStatusView(refund.status)} />
                    </td>
                    <td className={`${cell} text-right whitespace-nowrap tabular-nums`}>
                      {formatPaise(refund.amountPaise)}
                    </td>
                    <td className={`${cell} text-caption text-muted-foreground`}>
                      {refund.providerRef ?? t("admin.money.payments.noProvider")}
                    </td>
                    <td className={cell}>{refund.reason ?? t("admin.money.refunds.noReason")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="flex flex-col gap-3 md:hidden">
            {refunds.map((refund) => (
              <li
                key={refund.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-small font-medium text-foreground">
                    {formatTimeInZone(refund.occurredAt, SHOP_TIME_ZONE)}
                  </p>
                  <p className="text-small font-medium tabular-nums text-foreground">
                    {formatPaise(refund.amountPaise)}
                  </p>
                </div>
                <MoneyStatusBadge view={refundStatusView(refund.status)} />
                <dl className="grid grid-cols-2 gap-2">
                  <Field term={t("admin.money.refunds.columns.customer")}>
                    {refund.customerName ?? t("admin.money.payments.unknownCustomer")}
                  </Field>
                  <Field term={t("admin.money.refunds.columns.method")}>
                    {methodLabel(refund.method)}
                  </Field>
                  <Field term={t("admin.money.refunds.columns.payment")}>
                    <span className="font-mono text-caption">{refund.paymentId}</span>
                  </Field>
                  <Field term={t("admin.money.payments.columns.appointment")}>
                    {appointmentRef(refund.appointmentId)}
                  </Field>
                  <Field term={t("admin.money.refunds.columns.reason")}>
                    {refund.reason ?? t("admin.money.refunds.noReason")}
                  </Field>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
