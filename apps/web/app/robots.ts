import type { MetadataRoute } from "next";

import { absoluteUrl } from "@/lib/seo";

/**
 * robots.txt: the public storefront is crawlable; the development component
 * gallery and the API are not. The sitemap uses the same env-based origin as
 * canonical URLs (see lib/seo.ts).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/dev/", "/api/"],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
