import type { Metadata } from "next";
import { Suspense } from "react";

import { GallerySection, GallerySkeleton } from "@/components/gallery/gallery";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("gallery.meta.title"),
  description: t("gallery.meta.description"),
  path: "/gallery",
});

/**
 * Gallery page (docs/SPEC.md §9): filterable work photos, published only with
 * customer consent. The consent note and intro render immediately; the photo
 * grid streams in from the gallery data helper behind a Suspense boundary.
 */
export default function GalleryPage() {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-content flex-1 flex-col gap-8 px-gutter py-12 sm:px-gutter-md sm:py-16 lg:px-gutter-lg"
    >
      <header className="flex flex-col gap-3">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("gallery.page.title")}
        </h1>
        <p className="max-w-prose text-body text-muted-foreground">{t("gallery.page.intro")}</p>
        <p className="max-w-prose rounded-lg border border-border bg-muted px-4 py-3 text-small text-muted-foreground">
          {t("gallery.page.consentNote")}
        </p>
      </header>

      <Suspense fallback={<GallerySkeleton />}>
        <GallerySection nodeEnv={process.env.NODE_ENV} />
      </Suspense>
    </main>
  );
}
