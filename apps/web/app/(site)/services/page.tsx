import Image from "next/image";
import { Ornament } from "@/components/site/shop-mark";
import { ScrollControls } from "@/components/home/scroll-controls";
import { BookingBanner } from "@/components/home/shop-intro";
import { Message } from "@/lib/messages/customer";
import { ServicesSection } from "@/components/site/catalogue-sections";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ServicesSkeleton } from "@/components/services/services-list";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("services.meta.title"),
  description: t("services.meta.description"),
  path: "/services",
});

export default function ServicesPage() {
  return (
    <main id="main-content" tabIndex={-1} className="services-page">
      <div className="services-hero surface-dark">
        <Image
          src="/barber/beard.jpg"
          alt=""
          fill
          sizes="100vw"
          loading="eager"
          fetchPriority="high"
        />
        <p className="shop-kicker">
          <Message id="display.location" />
        </p>
        <h1>
          <Message id="services.page.title" />
        </h1>
        <Ornament />
        <p className="sr-only">
          <Message id="services.page.intro" />
        </p>
      </div>
      <div className="menu-band home-band">
        <div className="shop-wrap">
          <Suspense fallback={<ServicesSkeleton />}>
            <ServicesSection />
          </Suspense>
        </div>
      </div>
      <BookingBanner appointmentOnly />
      <ScrollControls />
    </main>
  );
}
