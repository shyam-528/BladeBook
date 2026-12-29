import { StyleGallery } from "@/components/gallery/style-gallery";
import { Message } from "@/lib/messages/customer";
import { GallerySection } from "@/components/site/catalogue-sections";
import type { Metadata } from "next";
import { Suspense } from "react";

import { GallerySkeleton } from "@/components/gallery/gallery";
import { t } from "@/lib/messages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: t("gallery.meta.title"),
  description: t("gallery.meta.description"),
  path: "/gallery",
});

export default function GalleryPage() {
  return (
    <main id="main-content" tabIndex={-1} className="gallery-page">
      <StyleGallery />
      <div className="shop-wrap gallery-work">
        <p>
          <Message id="gallery.page.consentNote" />
        </p>
        <Suspense fallback={<GallerySkeleton />}>
          <GallerySection nodeEnv={process.env.NODE_ENV} />
        </Suspense>
      </div>
    </main>
  );
}
