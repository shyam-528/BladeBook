import Link from "next/link";

import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

export interface HomeHeroProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/**
 * Hero: the two ways in (book or walk in) plus verified hours, on an Ink
 * surface. No shop photo exists yet, so outside production a clearly marked
 * placeholder stands in; production keeps the typographic hero only
 * (docs/UX-JOURNEYS.md §3.1, §8.2).
 */
export function HomeHero({ nodeEnv }: HomeHeroProps) {
  const showPhotoPlaceholder = nodeEnv !== "production";

  return (
    <section aria-labelledby="home-hero-heading" className="surface-dark bg-ink text-cream">
      <div
        className={cn(
          "mx-auto grid w-full max-w-content gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:px-gutter-lg lg:py-24",
          showPhotoPlaceholder && "lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-12",
        )}
      >
        <div className="flex flex-col items-start gap-4">
          <p className="text-caption font-medium tracking-[0.2em] text-brass uppercase">
            {t("home.hero.eyebrow")}
          </p>
          <h1 id="home-hero-heading" className="font-heading text-h1 text-cream sm:text-display">
            {t("home.hero.title")}
          </h1>
          <p className="max-w-prose text-body text-cream/80">{t("home.hero.intro")}</p>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <Button asChild size="lg" className="focus-visible:outline-ring-on-dark">
              <Link href="/book">{t("home.hero.bookCta")}</Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="border-cream bg-transparent text-cream hover:bg-cream/10 hover:text-cream active:bg-cream/15 focus-visible:outline-ring-on-dark"
            >
              <Link href="/queue">{t("home.hero.queueCta")}</Link>
            </Button>
          </div>
          <p className="text-small text-cream/80">{t("home.hero.hours")}</p>
        </div>

        {showPhotoPlaceholder ? (
          <div className="flex min-h-40 items-center justify-center rounded-lg border border-dashed border-cream/40 bg-cream/5 p-4 text-center text-caption text-cream/70 lg:min-h-64">
            {t("home.hero.photoPlaceholder")}
          </div>
        ) : null}
      </div>
    </section>
  );
}
