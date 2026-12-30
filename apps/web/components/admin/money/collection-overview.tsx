import Link from "next/link";
import { ArrowUpRight, Banknote, Clock3, Smartphone, Wallet } from "lucide-react";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import type { CashUpView } from "@/lib/server/admin-money";
import { CollectPayment } from "./collect-payment";
import { formatTimeInZone } from "@/lib/datetime";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";

export function CollectionOverview({
  day,
  summary,
  allowCollection,
}: {
  day: string;
  summary: CashUpView;
  allowCollection: boolean;
}) {
  const amount = (method: string) =>
    summary.byMethod.find((row) => row.method === method)?.capturedPaise ?? 0;
  const cards = [
    { icon: Wallet, label: t("admin.money.ledger.received"), value: summary.capturedPaise },
    { icon: Banknote, label: t("admin.money.ledger.cash"), value: amount("cash") },
    { icon: Smartphone, label: t("admin.money.ledger.upi"), value: amount("upi") },
    {
      icon: Clock3,
      label: t("admin.money.ledger.outstanding"),
      value: summary.unpaid.reduce((n, row) => n + row.balancePaise, 0),
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(({ icon: Icon, label, value }, index) => (
          <div
            key={label}
            className={
              index === 0
                ? "rounded-xl bg-foreground p-4 text-background"
                : "rounded-xl border border-border bg-card p-4 text-card-foreground"
            }
          >
            <dt className="flex flex-wrap items-center gap-2 text-small">
              <Icon size={18} aria-hidden />
              {label}
            </dt>
            <dd className="mt-3 break-words text-xl font-semibold tabular-nums sm:text-2xl">
              {formatPaise(value)}
            </dd>
          </div>
        ))}
      </dl>
      {summary.unpaid.length > 0 && (
        <section className="divide-y divide-border rounded-xl border border-border bg-card text-card-foreground">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
            <h2 className="font-heading text-h2">
              {t("admin.money.ledger.outstanding")} ({summary.unpaid.length})
            </h2>
            <Link
              href={`/admin/money?tab=cashup&date=${day}`}
              className="inline-flex items-center gap-1 text-small underline underline-offset-4"
            >
              {t("admin.money.tabs.cashup")}
              <ArrowUpRight size={15} aria-hidden />
            </Link>
          </div>
          {summary.unpaid.map((row) => (
            <div
              key={row.appointmentId}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="break-words text-label font-medium">
                  {row.customerName ?? t("admin.money.payments.unknownCustomer")} ·{" "}
                  {formatPaise(row.balancePaise)}
                </p>
                <p className="text-small text-muted-foreground">
                  {formatTimeInZone(row.startsAt, SHOP_TIME_ZONE)} ·{" "}
                  {row.barberName ?? t("admin.money.payments.unknownBarber")}
                </p>
              </div>
              {allowCollection &&
                (row.canCollect ? (
                  <CollectPayment
                    key={row.balancePaise}
                    appointmentId={row.appointmentId}
                    balancePaise={row.balancePaise}
                    customer={row.customerName ?? t("admin.money.payments.unknownCustomer")}
                  />
                ) : (
                  <span className="text-caption text-muted-foreground">
                    {t("admin.money.ledger.review")}
                  </span>
                ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
