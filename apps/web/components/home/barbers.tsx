import Link from "next/link";

import { SectionActionLink, SectionHeading } from "@/components/home/section-heading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { getPublicBarbers, type BarberSummary, type DataResult } from "@/lib/data/catalogue";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";

/** First letters of up to two words, e.g. "Barber A" -> "BA". */
export function barberInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const letters = parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

  return letters === "" ? "?" : letters;
}

/** Server wrapper: reads the public staff view, then hands the result to the view. */
export async function BarbersSection() {
  const result = await getPublicBarbers();

  return <BarbersView result={result} />;
}

/**
 * Barber cards from public.staff_public (name and title only - no contact
 * details). No photo exists yet, so each card shows an initials avatar
 * (docs/UX-JOURNEYS.md §8.2).
 */
export function BarbersView({ result }: { result: DataResult<BarberSummary[]> }) {
  return (
    <section aria-labelledby="barbers-heading" className="flex flex-col gap-4">
      <SectionHeading
        id="barbers-heading"
        title={t("home.barbers.heading")}
        action={
          result.status === "ok" && result.data.length > 0 ? (
            <SectionActionLink href="/barbers">{t("home.barbers.seeAll")}</SectionActionLink>
          ) : undefined
        }
      />

      {result.status === "error" ? (
        <ErrorState
          title={t("home.barbers.errorTitle")}
          description={t("home.barbers.errorDescription")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/">{t("common.retry")}</Link>
            </Button>
          }
        />
      ) : result.data.length === 0 ? (
        <EmptyState
          title={t("home.barbers.emptyTitle")}
          description={t("home.barbers.emptyDescription")}
          action={
            <Button asChild variant="outline" size="sm">
              <a href={shop.phoneHref}>{t("site.actions.callShop")}</a>
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {result.data.map((barber) => (
            <li key={barber.id}>
              <Card className="h-full flex-row items-center gap-4 px-4 py-4">
                <div
                  aria-hidden="true"
                  className="flex size-14 shrink-0 items-center justify-center rounded-full bg-ink font-heading text-h3 text-cream"
                >
                  {barberInitials(barber.displayName)}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="font-sans text-h3 font-bold text-foreground">
                    {barber.displayName}
                  </h3>
                  {barber.title ? (
                    <p className="text-small text-muted-foreground">{barber.title}</p>
                  ) : null}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Loading fallback with the same card layout. */
export function BarbersSkeleton() {
  return (
    <section
      aria-labelledby="barbers-loading-heading"
      aria-busy="true"
      className="flex flex-col gap-4"
    >
      <SectionHeading id="barbers-loading-heading" title={t("home.barbers.heading")} />
      <p role="status" className="sr-only">
        {t("home.barbers.loading")}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-24 rounded-lg" />
        <Skeleton className="h-24 rounded-lg" />
      </div>
    </section>
  );
}
