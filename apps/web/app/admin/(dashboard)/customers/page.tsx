import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireAdminArea } from "@/lib/admin/auth";
import { customerListHref, parseCustomerPage } from "@/lib/admin/customers";
import { firstSearchParam } from "@/lib/admin/search-params";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";
import { loadCustomersList } from "@/lib/server/admin-customers";

export const metadata: Metadata = {
  title: t("admin.customers.title"),
};

export const instant = false;

/**
 * Customers (docs/UX-JOURNEYS.md §6.3): server-side search by name or mobile,
 * one page of masked rows with consent chips, last visit and no-show count.
 * The guard resolves the role from the database; the service re-checks it and
 * never returns a raw mobile to this page.
 */
export default async function AdminCustomersPage({ searchParams }: PageProps<"/admin/customers">) {
  const actor = await requireAdminArea("customers");
  const params = await searchParams;
  const query = firstSearchParam(params.q);
  const page = parseCustomerPage(params.page);
  const result = await loadCustomersList(actor, { query, page });

  if (result.status === "error") {
    const forbidden = result.error.code === "FORBIDDEN";

    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.customers.title")}
        </h1>
        <ErrorState
          title={
            forbidden
              ? t("admin.customers.states.forbiddenTitle")
              : t("admin.customers.states.errorTitle")
          }
          description={
            forbidden
              ? t("admin.customers.states.forbiddenDescription")
              : t("admin.customers.states.errorDescription")
          }
          action={
            forbidden ? undefined : (
              <Button asChild variant="outline">
                <Link href="/admin/customers">{t("admin.customers.states.retry")}</Link>
              </Button>
            )
          }
        />
      </div>
    );
  }

  const list = result.data;
  const { pageInfo } = list;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.customers.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">{t("admin.customers.intro")}</p>
      </header>

      <form role="search" method="get" action="/admin/customers" className="flex flex-col gap-2">
        <Label htmlFor="customer-search">{t("admin.customers.search.label")}</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="customer-search"
            name="q"
            type="search"
            defaultValue={list.query}
            placeholder={t("admin.customers.search.placeholder")}
            aria-describedby="customer-search-hint"
            autoComplete="off"
            className="sm:max-w-md"
          />
          <div className="flex gap-2">
            <Button type="submit" variant="secondary">
              {t("admin.customers.search.submit")}
            </Button>
            {list.query === "" ? null : (
              <Button asChild variant="ghost">
                <Link href="/admin/customers">{t("admin.customers.search.clear")}</Link>
              </Button>
            )}
          </div>
        </div>
        <p id="customer-search-hint" className="text-caption text-muted-foreground">
          {t("admin.customers.search.hint")}
        </p>
      </form>

      {list.rows.length === 0 ? (
        pageInfo.total > 0 ? (
          <EmptyState
            title={t("admin.customers.states.emptyPageTitle")}
            description={t("admin.customers.states.emptyPageDescription")}
            action={
              <Button asChild variant="outline">
                <Link href={customerListHref(list.query, 1)}>
                  {t("admin.customers.states.backToFirstPage")}
                </Link>
              </Button>
            }
          />
        ) : list.query !== "" ? (
          <EmptyState
            title={t("admin.customers.states.noResultsTitle")}
            description={t("admin.customers.states.noResultsDescription")}
            action={
              <Button asChild variant="outline">
                <Link href="/admin/customers">{t("admin.customers.search.clear")}</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t("admin.customers.states.emptyTitle")}
            description={t("admin.customers.states.emptyDescription")}
          />
        )
      ) : (
        <>
          <p role="status" className="text-caption text-muted-foreground">
            {pageInfo.total === 1
              ? t("admin.customers.list.countOne", {
                  from: pageInfo.from,
                  to: pageInfo.to,
                  total: pageInfo.total,
                })
              : t("admin.customers.list.count", {
                  from: pageInfo.from,
                  to: pageInfo.to,
                  total: pageInfo.total,
                })}
          </p>

          <ul className="flex flex-col gap-3">
            {list.rows.map((customer) => (
              <li
                key={customer.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="font-heading text-h3 break-words text-foreground">
                      {customer.fullName}
                    </h2>
                    {customer.loginId && (
                      <p className="break-all font-mono text-small text-muted-foreground">
                        @{customer.loginId}
                      </p>
                    )}
                    <p className="text-small text-muted-foreground">
                      {t("admin.customers.list.mobile", { mobile: customer.mobileMasked })}
                    </p>
                  </div>
                  <div
                    role="group"
                    className="flex flex-wrap gap-1.5"
                    aria-label={t("admin.customers.list.consentLabel")}
                  >
                    <Badge variant={customer.consent.booking ? "brass" : "muted"}>
                      {customer.consent.booking
                        ? t("admin.customers.list.bookingOn")
                        : t("admin.customers.list.bookingOff")}
                    </Badge>
                    <Badge variant={customer.consent.marketing ? "brass" : "muted"}>
                      {customer.consent.marketing
                        ? t("admin.customers.list.marketingOn")
                        : t("admin.customers.list.marketingOff")}
                    </Badge>
                  </div>
                </div>

                <dl className="grid grid-cols-1 gap-2 text-small min-[400px]:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">{t("admin.customers.list.lastVisit")}</dt>
                    <dd className="text-foreground">
                      {customer.lastVisitAt === null
                        ? t("admin.customers.list.noVisits")
                        : formatDateInZone(customer.lastVisitAt, SHOP_TIME_ZONE)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("admin.customers.list.upcoming")}</dt>
                    <dd className="text-foreground">{customer.upcomingCount}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("admin.customers.list.noShows")}</dt>
                    <dd className="text-foreground">{customer.noShowCount}</dd>
                  </div>
                </dl>

                <div>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`/admin/customers/${customer.id}`}
                      aria-label={t("admin.customers.list.open", {
                        name: customer.fullName,
                      })}
                    >
                      {t("admin.customers.list.openShort")}
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          {pageInfo.pageCount > 1 ? (
            <nav
              aria-label={t("admin.customers.list.paginationLabel")}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              {pageInfo.hasPrevious ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={customerListHref(list.query, pageInfo.page - 1)}>
                    {t("admin.customers.list.previous")}
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled>
                  {t("admin.customers.list.previous")}
                </Button>
              )}
              <p className="text-caption text-muted-foreground">
                {t("admin.customers.list.page", {
                  page: pageInfo.page,
                  pages: pageInfo.pageCount,
                })}
              </p>
              {pageInfo.hasNext ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={customerListHref(list.query, pageInfo.page + 1)}>
                    {t("admin.customers.list.next")}
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled>
                  {t("admin.customers.list.next")}
                </Button>
              )}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
