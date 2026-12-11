import type { Metadata } from "next";
import { Suspense } from "react";

import { BarbersSection, BarbersSkeleton } from "@/components/barbers/barbers-directory";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("barbers.meta.title"),
  description: t("barbers.meta.description"),
  path: "/barbers",
});

/**
 * Barbers page (docs/SPEC.md §9): who cuts your hair, what each barber does,
 * when they work and - once the availability engine exists - the next free
 * slot. The directory streams in from the database behind a Suspense
 * boundary; the heading and intro render immediately.
 */
export default function BarbersPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-content flex-1 flex-col gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:px-gutter-lg"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("barbers.page.title")}
        </h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("barbers.page.intro")}</p>
      </header>

      {/*
        The streamed directory is wrapped in a reserved-height box: the
        skeleton and every resolved state (cards, empty, error) keep the same
        minimum height, so replacing one with the other never pushes the
        footer down (CLS). 28rem covers one full barber card at 360 px.
      */}
      <div className="flex min-h-[28rem] flex-col">
        <Suspense fallback={<BarbersSkeleton />}>
          <BarbersSection nodeEnv={process.env.NODE_ENV} />
        </Suspense>
      </div>
    </main>
  );
}
