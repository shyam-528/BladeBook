import type { MetadataRoute } from "next";

import { getPublishedGallery } from "@/lib/data/gallery";
import { absoluteUrl } from "@/lib/seo";
import { policyLinks, siteNavLinks } from "@/lib/site-links";

/** Gallery route: listed only once it has at least one published photo. */
export const galleryRoute = "/gallery";

/**
 * Real public storefront routes: the main navigation, the booking entry
 * point and the policy pages. /dev/components and /api are deliberately
 * absent - they are not part of the public site (see app/robots.ts).
 */
export const publicRoutes = [
  ...siteNavLinks.map((link) => link.href),
  "/book",
  ...policyLinks.map((link) => link.href),
] as const;

/**
 * Whether /gallery has anything published. A failed read counts as empty:
 * the sitemap must never advertise a page that may have nothing to show.
 */
async function hasPublishedGallery(): Promise<boolean> {
  const result = await getPublishedGallery();

  return result.status === "ok" && result.data.items.length > 0;
}

/**
 * sitemap.xml generated from the route list above. /gallery is dropped while
 * the gallery is empty (docs/UX-JOURNEYS.md §3.4 hides the nav item and the
 * sitemap entry).
 *
 * Reading the gallery makes this route data-dependent. It is still
 * prerendered today because the helper returns static data; once that read
 * touches the Supabase client (request-time APIs), Next.js renders the
 * sitemap per request instead, which is acceptable: the URL set changes
 * exactly when photos are published. There is deliberately no lastModified
 * date - a build timestamp is not a content change.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const includeGallery = await hasPublishedGallery();
  const routes = publicRoutes.filter((path) => path !== galleryRoute || includeGallery);

  return routes.map((path) => ({
    url: absoluteUrl(path),
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path.startsWith("/policies/") ? 0.3 : 0.8,
  }));
}
