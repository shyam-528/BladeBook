import { CollectionOverview } from "@/components/admin/money/collection-overview";
import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { CashUpSummary } from "@/components/admin/money/cash-up-summary";
import { CommissionView } from "@/components/admin/money/commission-view";
import { ExpensesPanel } from "@/components/admin/money/expenses-panel";
import { ExportPanel } from "@/components/admin/money/export-panel";
import { MoneyDateForm } from "@/components/admin/money/money-date-form";
import { MoneyRangeForm } from "@/components/admin/money/money-range-form";
import { MoneyTabs } from "@/components/admin/money/money-tabs";
import { PaymentsTable, RefundsTable } from "@/components/admin/money/transaction-tables";
import { requireAdminArea } from "@/lib/admin/auth";
import { canViewExpenses, parseMoneyDay, parseMoneyRange, parseMoneyTab } from "@/lib/admin/money";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateKeyLong, todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";
import type { ServiceError } from "@/lib/server/errors";
import {
  loadPaymentHistory,
  loadCommission,
  loadExpenses,
  loadMoneyDay,
} from "@/lib/server/admin-money";

export const metadata: Metadata = {
  title: t("admin.money.title"),
};

export const instant = false;

function moneyError(error: ServiceError, retryHref: string) {
  const forbidden = error.code === "FORBIDDEN";

  return (
    <ErrorState
      title={
        forbidden ? t("admin.money.states.forbiddenTitle") : t("admin.money.states.errorTitle")
      }
      description={
        forbidden
          ? t("admin.money.states.forbiddenDescription")
          : t("admin.money.states.errorDescription")
      }
      action={
        forbidden ? undefined : (
          <Button asChild variant="outline">
            <Link href={retryHref}>{t("admin.money.states.retry")}</Link>
          </Button>
        )
      }
    />
  );
}

/**
 * Money (docs/UX-JOURNEYS.md §6.5): payments, refunds, the A14 cash-up,
 * expenses, commission and the CSV export, in tabs filtered to the role.
 *
 * The guard resolves the role from the database; every service re-checks it.
 * All totals arrive summed as integer paise from the server - this page never
 * does money arithmetic and never changes a payment status.
 */
export default async function AdminMoneyPage({ searchParams }: PageProps<"/admin/money">) {
  const actor = await requireAdminArea("money");
  const params = await searchParams;
  const tab = parseMoneyTab(params.tab, actor.role);
  const today = todayKey(SHOP_TIME_ZONE);
  const { day, invalid: invalidDay } = parseMoneyDay(params.date, today);
  const range = parseMoneyRange(params.from, params.to, today);
  const dayLabel = formatDateKeyLong(day);

  const retryHref =
    tab === "commission" || tab === "export"
      ? `/admin/money?tab=${tab}&from=${range.from}&to=${range.to}`
      : `/admin/money?tab=${tab}&date=${day}`;

  const history = tab === "payments" && params.history === "all";
  const page =
    typeof params.page === "string" && /^[1-9]\d{0,5}$/.test(params.page) ? Number(params.page) : 1;
  const historyHref = (n: number) => `/admin/money?tab=payments&history=all&page=${n}`;
  let content: React.ReactNode;

  if (history) {
    const result = await loadPaymentHistory(actor, page);
    content =
      result.status === "error" ? (
        moneyError(result.error, historyHref(page))
      ) : (
        <>
          <PaymentsTable payments={result.data.payments} dayLabel={dayLabel} history />
          <div className="flex flex-wrap gap-3">
            {page > 1 && (
              <Button asChild variant="outline">
                <Link href={historyHref(page - 1)}>{t("admin.money.ledger.newer")}</Link>
              </Button>
            )}
            {result.data.hasMore && (
              <Button asChild variant="outline">
                <Link href={historyHref(page + 1)}>{t("admin.money.ledger.older")}</Link>
              </Button>
            )}
          </div>
        </>
      );
  } else if (tab === "payments" || tab === "refunds" || tab === "cashup") {
    const result = await loadMoneyDay(actor, day);

    content =
      result.status === "error" ? (
        moneyError(result.error, retryHref)
      ) : tab === "payments" ? (
        <>
          <CollectionOverview
            day={day}
            summary={result.data.cashUp}
            allowCollection={day <= today}
          />
          <PaymentsTable payments={result.data.payments} dayLabel={dayLabel} />
        </>
      ) : tab === "refunds" ? (
        <RefundsTable refunds={result.data.refunds} dayLabel={dayLabel} />
      ) : (
        <CashUpSummary cashUp={result.data.cashUp} dayLabel={dayLabel} />
      );
  } else if (tab === "expenses") {
    const result = await loadExpenses(actor, day);

    content =
      result.status === "error" ? (
        moneyError(result.error, retryHref)
      ) : (
        <ExpensesPanel view={result.data} dayLabel={dayLabel} />
      );
  } else if (tab === "commission") {
    const result = await loadCommission(actor, range.from, range.to);

    content =
      result.status === "error" ? (
        moneyError(result.error, retryHref)
      ) : (
        <div className="flex flex-col gap-4">
          <MoneyRangeForm tab="commission" range={range} />
          <CommissionView view={result.data} />
        </div>
      );
  } else {
    content = <ExportPanel range={range} canExportExpenses={canViewExpenses(actor.role)} />;
  }

  const showsDayPicker =
    tab === "payments" || tab === "refunds" || tab === "cashup" || tab === "expenses";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.money.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">{t("admin.money.intro")}</p>
      </header>

      <MoneyTabs role={actor.role} tab={tab} day={day} from={range.from} to={range.to} />

      {tab === "payments" && (
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant={history ? "outline" : "primary"}>
            <Link
              href={`/admin/money?tab=payments&date=${day}`}
              aria-current={history ? undefined : "page"}
            >
              {t("admin.money.ledger.day")}
            </Link>
          </Button>
          <Button asChild size="sm" variant={history ? "primary" : "outline"}>
            <Link href={historyHref(1)} aria-current={history ? "page" : undefined}>
              {t("admin.money.ledger.all")}
            </Link>
          </Button>
        </div>
      )}
      {showsDayPicker && !history ? (
        <div className="flex flex-col gap-3">
          <MoneyDateForm tab={tab} day={day} />
          {invalidDay ? (
            <p role="status" className="text-caption text-muted-foreground">
              {t("admin.money.date.invalid")}
            </p>
          ) : null}
        </div>
      ) : null}

      {content}
    </div>
  );
}
