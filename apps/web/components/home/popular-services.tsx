"use client";

import Link from "next/link";

import { SectionActionLink, SectionHeading } from "@/components/home/section-heading";
import { Button } from "@/components/ui/button";
import { ServiceItem } from "@/components/services/service-item";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { DataResult, ServiceSummary } from "@/lib/data/catalogue";
import { useT } from "@/lib/messages/customer";

import { shop } from "@/lib/shop";

function CallShopAction() {
  const t = useT();
  return (
    <Button asChild variant="outline" size="sm">
      <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
    </Button>
  );
}

/**
 * Popular service cards. Prices and durations come from the database as
 * stored; this view only formats them. Empty and error states are explicit,
 * never filled with fake rows (docs/UX-JOURNEYS.md §1.6).
 */
export function PopularServicesView({ result }: { result: DataResult<ServiceSummary[]> }) {
  const t = useT();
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
        <ul className="service-grid">
          {result.data.map((service) => (
            <ServiceItem key={service.slug} service={service} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Loading fallback: same layout as the cards, with an announced status. */
export function PopularServicesSkeleton() {
  const t = useT();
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
