import type { Metadata } from "next";

import { shop } from "@/lib/shop";

/**
 * Site origin used by canonical URLs, Open Graph, sitemap.xml and robots.txt.
 *
 * There is no production domain yet (docs/SHOP.md: "Domain: none as of now"),
 * so the origin comes from NEXT_PUBLIC_SITE_URL. When it is missing or invalid
 * we fall back to the local development origin instead of inventing a domain.
 */
export const SITE_URL_FALLBACK = "http://localhost:3000";

/** The suffix every page title gets through the root title template. */
export const TITLE_TEMPLATE = `%s | ${shop.name}`;

/**
 * Normalizes a configured site URL: trims whitespace and trailing slashes and
 * only accepts http(s) URLs. Anything else returns the documented fallback.
 */
export function resolveSiteUrl(value: string | undefined): string {
  const candidate = value?.trim();

  if (!candidate) {
    return SITE_URL_FALLBACK;
  }

  try {
    const url = new URL(candidate);

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return SITE_URL_FALLBACK;
    }

    return url.toString().replace(/\/+$/, "");
  } catch {
    return SITE_URL_FALLBACK;
  }
}

/** The configured site origin for the running process. */
export function siteUrl(): string {
  return resolveSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
}

/** Joins a site-relative path to the configured origin. */
export function absoluteUrl(path: string): string {
  const base = siteUrl();

  if (path === "" || path === "/") {
    return base;
  }

  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/** The full document title a page gets after the root template is applied. */
export function formatTitle(title: string): string {
  return `${title} | ${shop.name}`;
}

export interface PageMetadataInput {
  /** Page title without the shop name; the root template appends it. */
  title: string;
  description: string;
  /** Site-relative canonical path, e.g. "/services". */
  path: `/${string}` | "/";
}

/**
 * Shared per-page metadata: title and description, a canonical URL, and the
 * Open Graph and Twitter basics. metadataBase in the root layout turns the
 * relative paths into absolute URLs.
 */
export function pageMetadata({ title, description, path }: PageMetadataInput): Metadata {
  const fullTitle = formatTitle(title);

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: shop.name,
      locale: "en_IN",
      title: fullTitle,
      description,
      url: path,
    },
    twitter: {
      card: "summary",
      title: fullTitle,
      description,
    },
  };
}
