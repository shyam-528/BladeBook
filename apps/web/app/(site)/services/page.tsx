import type { Metadata } from "next";
import { Suspense } from "react";

import { ServicesSection, ServicesSkeleton } from "@/components/services/services-list";
import { t } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("services.meta.title"),
  description: t("services.meta.description"),
};

/**
 * Services page (docs/SPEC.md §9): every service with its category, price,
 * duration and a Book action. The catalogue streams in from the database
 * behind a Suspense boundary; the heading and intro render immediately.
 */
export default function ServicesPage() {
  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-content flex-1 flex-col gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:px-gutter-lg"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("services.page.title")}
        </h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("services.page.intro")}</p>
      </header>

      <Suspense fallback={<ServicesSkeleton />}>
        <ServicesSection />
      </Suspense>
    </main>
  );
}
