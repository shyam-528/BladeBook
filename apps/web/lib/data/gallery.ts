import type { DataResult } from "@/lib/data/catalogue";

/**
 * Public gallery reads for the storefront.
 *
 * The schema has no gallery table yet and the owner has supplied no consented
 * work photos, so this helper honestly returns an empty result. It exists so
 * the page is already data-driven: when a gallery table and consented photos
 * arrive, only this module changes and the page picks them up.
 *
 * Publishing rule (docs/SPEC.md §9): a work photo is shown only when the
 * customer consented. Never add stock or generated photos here
 * (docs/UX-JOURNEYS.md §3.4, §8.2).
 *
 * Image hosts: next/image only loads remote hosts listed in
 * `images.remotePatterns` (next.config.ts). Add the exact photo host there
 * when real photos arrive.
 */

type GalleryItemBase = {
  id: string;
  /** Owner-configured tag such as "Haircut", or null when untagged. */
  tag: string | null;
};

/**
 * One consented work photo. The union makes "a photo without alt text"
 * impossible: alt is required exactly when photoUrl exists.
 */
export type GalleryItem = GalleryItemBase &
  (
    | {
        /** Public URL of the consented photo. Never a fabricated URL. */
        photoUrl: string;
        /** Alt text describing the work shown. */
        alt: string;
      }
    | {
        photoUrl: null;
        alt: null;
      }
  );

export type GalleryData = {
  items: GalleryItem[];
};

/**
 * Published, consented gallery items in display order.
 *
 * TODO(gallery): read published rows from the gallery table through the
 * anon-key server client once the owner's schema and upload flow exist. Until
 * then the honest answer is "nothing published", never placeholder images.
 */
export async function getPublishedGallery(): Promise<DataResult<GalleryData>> {
  return { status: "ok", data: { items: [] } };
}

/** Unique non-blank tags in first-appearance order, for the filter chips. */
export function galleryTags(items: GalleryItem[]): string[] {
  const tags: string[] = [];

  for (const item of items) {
    const tag = item.tag?.trim();

    if (tag && !tags.includes(tag)) {
      tags.push(tag);
    }
  }

  return tags;
}

export type GalleryGroup = {
  /** Tag as stored, or null for untagged items. */
  tag: string | null;
  items: GalleryItem[];
};

/**
 * Groups photos by tag while keeping display order: tags appear in the order
 * of their first photo and photos inside a group keep their incoming order.
 * A blank tag counts as untagged.
 */
export function groupGalleryByTag(items: GalleryItem[]): GalleryGroup[] {
  const groups = new Map<string | null, GalleryItem[]>();

  for (const item of items) {
    const tag = item.tag?.trim() || null;
    const group = groups.get(tag);

    if (group) {
      group.push(item);
    } else {
      groups.set(tag, [item]);
    }
  }

  return Array.from(groups, ([tag, grouped]) => ({ tag, items: grouped }));
}
