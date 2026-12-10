import { describe, expect, it } from "vitest";

import {
  galleryTags,
  getPublishedGallery,
  groupGalleryByTag,
  type GalleryItem,
} from "./gallery";

/** Test-only fixtures; they are never rendered as shop content. */
const tagged: GalleryItem = {
  id: "photo-1",
  photoUrl: "https://example.test/haircut.jpg",
  alt: "A short haircut",
  tag: "Haircut",
};

const taggedAgain: GalleryItem = {
  id: "photo-2",
  photoUrl: "https://example.test/beard.jpg",
  alt: "A trimmed beard",
  tag: "Beard trim",
};

const untagged: GalleryItem = {
  id: "photo-3",
  photoUrl: null,
  alt: null,
  tag: null,
};

const blankTag: GalleryItem = {
  id: "photo-4",
  photoUrl: "https://example.test/shave.jpg",
  alt: "A close shave",
  tag: "   ",
};

describe("getPublishedGallery", () => {
  it("returns an honest empty result while no gallery data source exists", async () => {
    await expect(getPublishedGallery()).resolves.toEqual({
      status: "ok",
      data: { items: [] },
    });
  });
});

describe("galleryTags", () => {
  it("returns unique non-blank tags in first-appearance order", () => {
    const items: GalleryItem[] = [tagged, taggedAgain, untagged, blankTag, tagged];

    expect(galleryTags(items)).toEqual(["Haircut", "Beard trim"]);
  });

  it("returns no tags for an empty gallery", () => {
    expect(galleryTags([])).toEqual([]);
  });
});

describe("groupGalleryByTag", () => {
  it("groups photos by tag, keeping display order and one untagged group", () => {
    const groups = groupGalleryByTag([tagged, untagged, taggedAgain, blankTag]);

    expect(groups.map((group) => group.tag)).toEqual(["Haircut", null, "Beard trim"]);
    expect(groups[1]?.items.map((item) => item.id)).toEqual(["photo-3", "photo-4"]);
  });

  it("returns no groups for an empty gallery", () => {
    expect(groupGalleryByTag([])).toEqual([]);
  });
});
