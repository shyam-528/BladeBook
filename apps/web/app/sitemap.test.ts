import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getPublishedGallery, type GalleryItem } from "@/lib/data/gallery";

import sitemap, { publicRoutes } from "./sitemap";

vi.mock("@/lib/data/gallery", () => ({
  getPublishedGallery: vi.fn(),
}));

const mockedGetPublishedGallery = vi.mocked(getPublishedGallery);

/** Test-only fixture; it is never rendered as shop content. */
const publishedItem: GalleryItem = {
  id: "photo-1",
  photoUrl: "https://example.test/haircut.jpg",
  alt: "A short haircut",
  tag: "Haircut",
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://honeyglow.example");
  mockedGetPublishedGallery.mockResolvedValue({ status: "ok", data: { items: [] } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("sitemap", () => {
  it("lists every public route with content once, in navigation order", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).toEqual([
      "https://honeyglow.example",
      "https://honeyglow.example/services",
      "https://honeyglow.example/barbers",
      "https://honeyglow.example/contact",
      "https://honeyglow.example/book",
      "https://honeyglow.example/policies/privacy",
      "https://honeyglow.example/policies/cancellation",
      "https://honeyglow.example/policies/refund",
      "https://honeyglow.example/policies/terms",
    ]);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("leaves the gallery out while no photo is published", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).not.toContain("https://honeyglow.example/gallery");
  });

  it("leaves the gallery out when the gallery read fails", async () => {
    mockedGetPublishedGallery.mockResolvedValue({ status: "error" });

    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).not.toContain("https://honeyglow.example/gallery");
  });

  it("adds the gallery in navigation order once a photo is published", async () => {
    mockedGetPublishedGallery.mockResolvedValue({
      status: "ok",
      data: { items: [publishedItem] },
    });

    const urls = (await sitemap()).map((entry) => entry.url);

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
    expect(urls).toHaveLength(publicRoutes.length);
  });

  it("includes the booking entry point and every policy page", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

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

  it("excludes the development component gallery and the API", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls.some((url) => url.includes("/dev"))).toBe(false);
    expect(urls.some((url) => url.includes("/api"))).toBe(false);
  });

  it("uses the documented localhost fallback when no site URL is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");

    expect((await sitemap())[0]?.url).toBe("http://localhost:3000");
  });
});
