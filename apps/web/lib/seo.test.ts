import { afterEach, describe, expect, it, vi } from "vitest";

import {
  absoluteUrl,
  formatTitle,
  pageMetadata,
  resolveSiteUrl,
  SITE_URL_FALLBACK,
  siteUrl,
} from "./seo";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveSiteUrl", () => {
  it("falls back to localhost when the value is missing or blank", () => {
    expect(resolveSiteUrl(undefined)).toBe(SITE_URL_FALLBACK);
    expect(resolveSiteUrl("")).toBe(SITE_URL_FALLBACK);
    expect(resolveSiteUrl("   ")).toBe(SITE_URL_FALLBACK);
  });

  it("normalizes a valid http(s) origin", () => {
    expect(resolveSiteUrl("https://honeyglow.example/")).toBe("https://honeyglow.example");
    expect(resolveSiteUrl(" https://honeyglow.example/shop/ ")).toBe(
      "https://honeyglow.example/shop",
    );
    expect(resolveSiteUrl("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("rejects malformed and non-http values instead of guessing", () => {
    expect(resolveSiteUrl("not a url")).toBe(SITE_URL_FALLBACK);
    expect(resolveSiteUrl("ftp://honeyglow.example")).toBe(SITE_URL_FALLBACK);
  });
});

describe("siteUrl", () => {
  it("uses NEXT_PUBLIC_SITE_URL when set", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://honeyglow.example");

    expect(siteUrl()).toBe("https://honeyglow.example");
  });

  it("falls back when the variable is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");

    expect(siteUrl()).toBe(SITE_URL_FALLBACK);
  });
});

describe("absoluteUrl", () => {
  it("joins site-relative paths to the configured origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://honeyglow.example");

    expect(absoluteUrl("/")).toBe("https://honeyglow.example");
    expect(absoluteUrl("/services")).toBe("https://honeyglow.example/services");
    expect(absoluteUrl("book")).toBe("https://honeyglow.example/book");
  });
});

describe("pageMetadata", () => {
  it("sets title, canonical, Open Graph and Twitter basics", () => {
    const metadata = pageMetadata({
      title: "Services and prices",
      description: "Prices and durations for every service.",
      path: "/services",
    });

    expect(metadata.title).toBe("Services and prices");
    expect(metadata.description).toBe("Prices and durations for every service.");
    expect(metadata.alternates?.canonical).toBe("/services");
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      siteName: "HoneyGlow",
      title: "Services and prices | HoneyGlow",
      description: "Prices and durations for every service.",
      url: "/services",
    });
    expect(metadata.twitter).toMatchObject({
      card: "summary",
      title: "Services and prices | HoneyGlow",
      description: "Prices and durations for every service.",
    });
  });

  it("formats the full title with the shop name", () => {
    expect(formatTitle("Gallery")).toBe("Gallery | HoneyGlow");
  });
});
