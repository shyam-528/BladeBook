import Link from "next/link";

import { SectionActionLink, SectionHeading } from "@/components/home/section-heading";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { getPublishedServices, type DataResult, type ServiceSummary } from "@/lib/data/catalogue";
import { t } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import { shop } from "@/lib/shop";

/** How many services the home page previews before "See all services". */
const POPULAR_SERVICES_LIMIT = 3;

function CallShopAction() {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
    </Button>
  );
}

/** Server wrapper: reads the catalogue, then hands the result to the view. */
export async function PopularServicesSection() {
  const result = await getPublishedServices({ limit: POPULAR_SERVICES_LIMIT });

  return <PopularServicesView result={result} />;
}

/**
 * Popular service cards. Prices and durations come from the database as
 * stored; this view only formats them. Empty and error states are explicit,
 * never filled with fake rows (docs/UX-JOURNEYS.md §1.6).
 */
export function PopularServicesView({ result }: { result: DataResult<ServiceSummary[]> }) {
  return (
    <section aria-labelledby="popular-services-heading" className="flex flex-col gap-4">
      <SectionHeading
        id="popular-services-heading"
        title={t("home.services.heading")}
        action={
          result.status === "ok" && result.data.length > 0 ? (
            <SectionActionLink href="/services">{t("home.services.seeAll")}</SectionActionLink>
          ) : undefined
        }
      />

      {result.status === "error" ? (
        <ErrorState
          title={t("home.services.errorTitle")}
          description={t("home.services.errorDescription")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/">{t("common.retry")}</Link>
            </Button>
          }
        />
      ) : result.data.length === 0 ? (
        <EmptyState
          title={t("home.services.emptyTitle")}
          description={t("home.services.emptyDescription")}
          action={<CallShopAction />}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {result.data.map((service) => (
            <li key={service.id}>
              <Card className="h-full gap-3 py-4">
                <CardHeader>
                  <h3 className="font-sans text-h3 font-bold text-foreground">{service.name}</h3>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-small text-muted-foreground">
                    {t("home.services.priceDuration", {
                      price: formatPaise(service.pricePaise),
                      minutes: service.durationMinutes,
                    })}
                  </p>
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href="/book"
                      aria-label={t("home.services.bookService", { service: service.name })}
                    >
                      {t("home.services.book")}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Loading fallback: same layout as the cards, with an announced status. */
export function PopularServicesSkeleton() {
  return (
    <section
      aria-labelledby="popular-services-loading-heading"
      aria-busy="true"
      className="flex flex-col gap-4"
    >
      <SectionHeading id="popular-services-loading-heading" title={t("home.services.heading")} />
      <p role="status" className="sr-only">
        {t("home.services.loading")}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-32 rounded-lg" />
        <Skeleton className="h-32 rounded-lg" />
      </div>
    </section>
  );
}
