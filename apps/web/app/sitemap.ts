import type { MetadataRoute } from "next";

import { absoluteUrl } from "@/lib/seo";
import { policyLinks, siteNavLinks } from "@/lib/site-links";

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
 * sitemap.xml generated from the route list above. There is no lastModified
 * date: a build timestamp is not a content change and would make the route
 * dynamic under cacheComponents.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return publicRoutes.map((path) => ({
    url: absoluteUrl(path),
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path.startsWith("/policies/") ? 0.3 : 0.8,
  }));
}
