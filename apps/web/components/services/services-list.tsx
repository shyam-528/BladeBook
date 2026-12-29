"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { ServiceItem } from "@/components/services/service-item";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { DataResult, ServiceSummary } from "@/lib/data/catalogue";
import { useT } from "@/lib/messages/customer";

import { shop } from "@/lib/shop";

export type ServiceGroup = {
  /** Category as stored, or null for services without one. */
  category: string | null;
  services: ServiceSummary[];
};

/**
 * Groups services by category while keeping the database display order:
 * categories appear in the order of their first service and the services
 * inside a group keep their sort_order. A blank category counts as none.
 */
export function groupServicesByCategory(services: ServiceSummary[]): ServiceGroup[] {
  const groups = new Map<string | null, ServiceSummary[]>();

  for (const service of services) {
    const category = service.category?.trim() || null;
    const group = groups.get(category);

    if (group) {
      group.push(service);
    } else {
      groups.set(category, [service]);
    }
  }

  return Array.from(groups, ([category, grouped]) => ({ category, services: grouped }));
}

/**
 * In-page anchor for a category chip. The index keeps ids unique even when
 * two category names normalise to the same slug (or a Tamil name has none).
 */
function categoryAnchorId(category: string, index: number): string {
  const slug = category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug ? `category-${index}-${slug}` : `category-${index}`;
}

/**
 * Full service list. Published prices are displayed exactly as the
 * database stores them (integer paise, formatted only); nothing is calculated
 * here. Services are grouped by category when categories exist and shown as a
 * flat "All services" list otherwise (docs/UX-JOURNEYS.md §8.2).
 */
export function ServicesView({ result }: { result: DataResult<ServiceSummary[]> }) {
  const t = useT();
  if (result.status === "error") {
    return (
      <ErrorState
        title={t("services.errorTitle")}
        description={t("services.errorDescription")}
        action={
          <Button asChild variant="outline" size="sm">
            {/* Same route: a navigation re-runs the server read. */}
            <Link href="/services">{t("common.retry")}</Link>
          </Button>
        }
      />
    );
  }

  if (result.data.length === 0) {
    return (
      <EmptyState
        title={t("services.emptyTitle")}
        description={t("services.emptyDescription")}
        action={
          <Button asChild variant="outline" size="sm">
            <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
          </Button>
        }
      />
    );
  }

  const groups = groupServicesByCategory(result.data);
  const hasCategories = groups.some((group) => group.category !== null);

  return (
    <section
      id="services-list"
      aria-label={t("services.list.heading")}
      className="flex flex-col gap-6"
    >
      {hasCategories ? (
        <nav aria-label={t("services.categories.label")}>
          <ul className="flex flex-wrap justify-center gap-2">
            <li>
              <a
                href="#services-list"
                className="inline-flex min-h-touch items-center border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
              >
                {t("services.categories.all")}
              </a>
            </li>
            {groups.map((group, index) =>
              group.category === null ? null : (
                <li key={group.category}>
                  <a
                    href={`#${categoryAnchorId(group.category, index)}`}
                    className="inline-flex min-h-touch items-center border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
                  >
                    {group.category}
                  </a>
                </li>
              ),
            )}
          </ul>
        </nav>
      ) : null}

      {groups.map((group, index) => {
        const headingId =
          group.category === null
            ? "services-uncategorised"
            : categoryAnchorId(group.category, index);

        return (
          <section
            key={group.category ?? "uncategorised"}
            aria-labelledby={headingId}
            className="flex flex-col gap-3"
          >
            <h2
              id={headingId}
              className={
                hasCategories ? "text-center font-heading text-h2 text-foreground" : "sr-only"
              }
            >
              {group.category ??
                (hasCategories ? t("services.categories.other") : t("services.list.heading"))}
            </h2>
            <ul className="service-grid">
              {group.services.map((service) => (
                <ServiceItem key={service.slug} service={service} />
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}

export function ServicesSkeleton() {
  const t = useT();
  return (
    <section aria-busy="true" aria-label={t("services.list.heading")} className="service-grid">
      <p role="status" className="sr-only">
        {t("services.loading")}
      </p>
      {[0, 1].map((row) => (
        <div key={row} className="menu-card salon-card">
          <Skeleton className="size-12 rounded-full" />
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-6 w-24" />
        </div>
      ))}
    </section>
  );
}
