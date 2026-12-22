import type { Metadata } from "next";
import Link from "next/link";

import { AuditFiltersForm } from "@/components/admin/audit/audit-filters";
import { AuditTable } from "@/components/admin/audit/audit-table";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { hasAuditFilters, auditListHref, parseAuditFilters } from "@/lib/admin/audit";
import { requireAdminArea } from "@/lib/admin/auth";
import { t } from "@/lib/messages";
import { loadAuditPage } from "@/lib/server/admin-audit";
import type { ServiceError } from "@/lib/server/errors";

export const metadata: Metadata = {
  title: t("admin.nav.audit"),
};

export const instant = false;

function auditError(error: ServiceError, retryHref: string) {
  const forbidden = error.code === "FORBIDDEN";

  return (
    <ErrorState
      title={
        forbidden ? t("admin.audit.states.forbiddenTitle") : t("admin.audit.states.errorTitle")
      }
      description={
        forbidden
          ? t("admin.audit.states.forbiddenDescription")
          : t("admin.audit.states.errorDescription")
      }
      action={
        forbidden ? undefined : (
          <Button asChild variant="outline">
            <Link href={retryHref}>{t("admin.audit.states.retry")}</Link>
          </Button>
        )
      }
    />
  );
}

/**
 * Audit log (docs/UX-JOURNEYS.md §6.7, docs/SPEC.md §2 rule 8, §10): an
 * owner-only, read-only, paginated list of recorded changes with filters for
 * actor, action prefix, entity and shop-day range.
 *
 * Rows are curated by lib/server/admin-audit.ts: raw before/after payloads,
 * tokens, full mobiles and message bodies are never rendered.
 */
export default async function AdminAuditPage({ searchParams }: PageProps<"/admin/audit">) {
  const actor = await requireAdminArea("audit");
  const params = await searchParams;
  const filters = parseAuditFilters(params);
  const result = await loadAuditPage(actor, filters);
  const retryHref = auditListHref(filters, filters.page);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.audit.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">{t("admin.audit.intro")}</p>
      </header>

      <AuditFiltersForm
        filters={filters}
        staff={result.status === "ok" ? result.data.staff : []}
      />

      {result.status === "error" ? (
        auditError(result.error, retryHref)
      ) : result.data.entries.length === 0 ? (
        hasAuditFilters(filters) ? (
          <EmptyState
            title={t("admin.audit.states.filteredEmptyTitle")}
            description={t("admin.audit.states.filteredEmptyDescription")}
            action={
              <Button asChild variant="outline">
                <Link href="/admin/audit">{t("admin.audit.filters.clear")}</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t("admin.audit.states.emptyTitle")}
            description={t("admin.audit.states.emptyDescription")}
          />
        )
      ) : (
        <div className="flex flex-col gap-4">
          <AuditTable entries={result.data.entries} />

          <nav
            aria-label={t("admin.audit.pager.page", {
              page: result.data.pageInfo.page,
              pages: result.data.pageInfo.pageCount,
            })}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
          >
            <p className="text-caption text-muted-foreground">
              {t("admin.audit.pager.range", {
                from: result.data.pageInfo.from,
                to: result.data.pageInfo.to,
                total: result.data.pageInfo.total,
              })}{" "}
              ·{" "}
              {t("admin.audit.pager.page", {
                page: result.data.pageInfo.page,
                pages: result.data.pageInfo.pageCount,
              })}
            </p>
            <div className="flex gap-2">
              {result.data.pageInfo.hasPrevious ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={auditListHref(filters, result.data.pageInfo.page - 1)}>
                    {t("admin.audit.pager.previous")}
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled>
                  {t("admin.audit.pager.previous")}
                </Button>
              )}
              {result.data.pageInfo.hasNext ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={auditListHref(filters, result.data.pageInfo.page + 1)}>
                    {t("admin.audit.pager.next")}
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled>
                  {t("admin.audit.pager.next")}
                </Button>
              )}
            </div>
          </nav>
        </div>
      )}
    </div>
  );
}
