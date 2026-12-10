import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { getPublishedServices, type DataResult, type ServiceSummary } from "@/lib/data/catalogue";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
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
 * Booking link for one service. The booking flow arrives in Phase 3; the
 * `service` query parameter is the documented preselection handoff
 * (docs/UX-JOURNEYS.md §4.0), so linking it now is safe - the server decides
 * the price and availability when the flow exists.
 */
function bookHref(service: ServiceSummary): string {
  return `/book?service=${encodeURIComponent(service.slug)}`;
}

/** Server wrapper: reads the public catalogue, then hands the result to the view. */
export async function ServicesSection() {
  const result = await getPublishedServices();

  return <ServicesView result={result} />;
}

/**
 * Full service list. Prices and durations are displayed exactly as the
 * database stores them (integer paise, formatted only); nothing is calculated
 * here. Services are grouped by category when categories exist and shown as a
 * flat "All services" list otherwise (docs/UX-JOURNEYS.md §8.2).
 */
export function ServicesView({ result }: { result: DataResult<ServiceSummary[]> }) {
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
          <ul className="flex flex-wrap gap-2">
            <li>
              <a
                href="#services-list"
                className="inline-flex min-h-touch items-center rounded-lg border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
              >
                {t("services.categories.all")}
              </a>
            </li>
            {groups.map((group, index) =>
              group.category === null ? null : (
                <li key={group.category}>
                  <a
                    href={`#${categoryAnchorId(group.category, index)}`}
                    className="inline-flex min-h-touch items-center rounded-lg border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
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
              className={hasCategories ? "font-heading text-h2 text-foreground" : "sr-only"}
            >
              {group.category ??
                (hasCategories ? t("services.categories.other") : t("services.list.heading"))}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {group.services.map((service) => (
                <ServiceItem key={service.id} service={service} />
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}

function ServiceItem({ service }: { service: ServiceSummary }) {
  return (
    <li>
      <Card className="h-full gap-3 px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-sans text-h3 font-bold text-foreground">{service.name}</h3>
          {service.description ? (
            <p className="max-w-prose text-small text-muted-foreground">{service.description}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-small text-muted-foreground">
            {t("services.priceDuration", {
              price: formatPaise(service.pricePaise),
              minutes: service.durationMinutes,
            })}
          </p>
          <Button asChild size="sm" variant="outline">
            <Link
              href={bookHref(service)}
              aria-label={t("services.bookService", { service: service.name })}
            >
              {t("services.book")}
            </Link>
          </Button>
        </div>
      </Card>
    </li>
  );
}

/** Loading fallback: three rows shaped like the real cards, with a text status. */
export function ServicesSkeleton() {
  return (
    <section
      aria-busy="true"
      aria-label={t("services.list.heading")}
      className="flex flex-col gap-3"
    >
      <p role="status" className="sr-only">
        {t("services.loading")}
      </p>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex flex-col gap-3 rounded-lg border border-border px-4 py-4 sm:px-6"
        >
          <Skeleton className="h-5 w-40" />
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-touch w-20 rounded-lg" />
          </div>
        </div>
      ))}
    </section>
  );
}
