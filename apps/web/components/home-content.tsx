import { Suspense } from "react";
import {
  PopularServicesSection,
  AppointmentSection,
  PriceSection,
} from "@/components/site/catalogue-sections";
import { FindUsSection } from "@/components/home/find-us";
import { GalleryTeaser } from "@/components/home/gallery-teaser";
import { HomeHero } from "@/components/home/home-hero";
import { PopularServicesSkeleton } from "@/components/home/popular-services";
import { ReviewsSection } from "@/components/home/reviews";
import { BookingBanner, ShopIntro } from "@/components/home/shop-intro";
import { ScrollControls } from "@/components/home/scroll-controls";

export interface HomeContentProps {
  nodeEnv: string | undefined;
}

export function HomeContent({ nodeEnv }: HomeContentProps) {
  return (
    <main id="main-content" tabIndex={-1} className="home-page">
      <HomeHero />
      <ShopIntro />
      <div className="home-band menu-band">
        <div className="shop-wrap">
          <Suspense fallback={<PopularServicesSkeleton />}>
            <PopularServicesSection />
          </Suspense>
        </div>
      </div>
      <Suspense fallback={<div className="chair-panel" aria-busy="true" />}>
        <AppointmentSection />
      </Suspense>
      <Suspense fallback={null}>
        <PriceSection />
      </Suspense>
      <BookingBanner />
      {nodeEnv !== "production" && (
        <div className="shop-wrap sample-sections">
          <GalleryTeaser nodeEnv={nodeEnv} />
          <ReviewsSection nodeEnv={nodeEnv} />
        </div>
      )}
      <div className="home-band shop-wrap visit-details">
        <FindUsSection />
      </div>
      <ScrollControls />
    </main>
  );
}
