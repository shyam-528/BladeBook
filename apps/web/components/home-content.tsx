import { Suspense } from "react";

import { BarbersSection, BarbersSkeleton } from "@/components/home/barbers";
import { FindUsSection } from "@/components/home/find-us";
import { GalleryTeaser } from "@/components/home/gallery-teaser";
import { HomeHero } from "@/components/home/home-hero";
import {
  PopularServicesSection,
  PopularServicesSkeleton,
} from "@/components/home/popular-services";
import { ReviewsSection } from "@/components/home/reviews";

export interface HomeContentProps {
  /**
   * NODE_ENV of the running process. Passed in so the placeholder gate is
   * deterministic and both branches can be unit-tested (SPEC §2 rule 3).
   */
  nodeEnv: string | undefined;
}

/**
 * Storefront home page, in the order from docs/SPEC.md §9: hero with the two
 * ways in, popular services, barbers, gallery, reviews, then location, hours
 * and contact.
 *
 * Data-driven sections read Supabase inside their own Suspense boundary, so
 * the hero and the contact block render immediately while services and
 * barbers stream in with skeletons. Missing shop content is never invented:
 * it is a labelled placeholder in development and hidden in production.
 */
export function HomeContent({ nodeEnv }: HomeContentProps) {
  return (
    <main id="main-content" tabIndex={-1} className="flex flex-1 flex-col">
      <HomeHero nodeEnv={nodeEnv} />

      <div className="mx-auto flex w-full max-w-content flex-col gap-12 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:gap-16 lg:px-gutter-lg">
        <Suspense fallback={<PopularServicesSkeleton />}>
          <PopularServicesSection />
        </Suspense>

        <Suspense fallback={<BarbersSkeleton />}>
          <BarbersSection />
        </Suspense>

        <GalleryTeaser nodeEnv={nodeEnv} />
        <ReviewsSection nodeEnv={nodeEnv} />
        <FindUsSection nodeEnv={nodeEnv} />
      </div>
    </main>
  );
}
