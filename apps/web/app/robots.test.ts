import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import robots from "./robots";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://honeyglow.example");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("robots", () => {
  it("allows the public site and blocks the dev gallery and the API", () => {
    expect(robots().rules).toMatchObject({
      userAgent: "*",
      allow: "/",
      disallow: ["/dev/", "/api/"],
    });
  });

  it("points crawlers at the sitemap", () => {
    expect(robots().sitemap).toBe("https://honeyglow.example/sitemap.xml");
  });

  it("uses the documented localhost fallback when no site URL is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");

    expect(robots().sitemap).toBe("http://localhost:3000/sitemap.xml");
  });
});
