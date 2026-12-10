import { SectionHeading } from "@/components/home/section-heading";
import { EmptyState } from "@/components/ui/empty-state";
import { t } from "@/lib/messages";

export interface ReviewsSectionProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/**
 * Reviews. There is no public reviews data yet, so this never renders stars,
 * counts or invented quotes: it shows an honest empty state in development
 * and is hidden in production, as missing content must be
 * (docs/SPEC.md §2 rule 3, docs/UX-JOURNEYS.md §8.2).
 */
export function ReviewsSection({ nodeEnv }: ReviewsSectionProps) {
  if (nodeEnv === "production") {
    return null;
  }

  return (
    <section aria-labelledby="reviews-heading" className="flex flex-col gap-4">
      <SectionHeading id="reviews-heading" title={t("home.reviews.heading")} />
      <EmptyState
        title={t("home.reviews.emptyTitle")}
        description={t("home.reviews.emptyDescription")}
      />
      <p className="text-caption text-muted-foreground">{t("home.reviews.placeholder")}</p>
    </section>
  );
}
