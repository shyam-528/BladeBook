import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import sitemap, { publicRoutes } from "./sitemap";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://honeyglow.example");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sitemap", () => {
  it("lists every real public route once, in navigation order", () => {
    const urls = sitemap().map((entry) => entry.url);

    expect(urls).toEqual([
      "https://honeyglow.example",
      "https://honeyglow.example/services",
      "https://honeyglow.example/barbers",
      "https://honeyglow.example/gallery",
      "https://honeyglow.example/contact",
      "https://honeyglow.example/book",
      "https://honeyglow.example/policies/privacy",
      "https://honeyglow.example/policies/cancellation",
      "https://honeyglow.example/policies/refund",
      "https://honeyglow.example/policies/terms",
    ]);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("includes the booking entry point and every policy page", () => {
    const urls = sitemap().map((entry) => entry.url);

    expect(urls).toContain("https://honeyglow.example/book");

    for (const path of [
      "/policies/privacy",
      "/policies/cancellation",
      "/policies/refund",
      "/policies/terms",
    ]) {
      expect(urls).toContain(`https://honeyglow.example${path}`);
    }
  });

  it("excludes the development component gallery and the API", () => {
    const urls = sitemap().map((entry) => entry.url);

    expect(urls.some((url) => url.includes("/dev"))).toBe(false);
    expect(urls.some((url) => url.includes("/api"))).toBe(false);
  });

  it("uses the documented localhost fallback when no site URL is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");

    expect(sitemap()[0]?.url).toBe("http://localhost:3000");
  });

  it("serves exactly the exported public route list", () => {
    expect(sitemap()).toHaveLength(publicRoutes.length);
  });
});
