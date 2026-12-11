import Image from "next/image";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { DataResult } from "@/lib/data/catalogue";
import {
  galleryTags,
  getPublishedGallery,
  groupGalleryByTag,
  type GalleryData,
  type GalleryItem,
} from "@/lib/data/gallery";
import { t } from "@/lib/messages";

/**
 * Gallery page content (docs/SPEC.md §9: filterable work photos, published
 * only with consent). It is not a stock-photo wall: photos come from
 * lib/data/gallery.ts, which honestly returns nothing until the owner supplies
 * consented work photos. The filter chips are driven by the tags that exist,
 * so they stay hidden while the gallery is empty.
 */

/** In-page anchor for a tag chip. The index keeps ids unique on slug clashes. */
export function tagAnchorId(tag: string, index: number): string {
  const slug = tag
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug ? `gallery-tag-${index}-${slug}` : `gallery-tag-${index}`;
}

/** Server wrapper: reads the public gallery, then hands the result to the view. */
export async function GallerySection({ nodeEnv }: { nodeEnv: string | undefined }) {
  const result = await getPublishedGallery();

  return <GalleryView result={result} nodeEnv={nodeEnv} />;
}

export type GalleryViewProps = {
  result: DataResult<GalleryData>;
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
};

export function GalleryView({ result, nodeEnv }: GalleryViewProps) {
  if (result.status === "error") {
    return (
      <ErrorState
        title={t("gallery.errorTitle")}
        description={t("gallery.errorDescription")}
        action={
          <Button asChild variant="outline" size="sm">
            {/* Same route: a navigation re-runs the server read. */}
            <Link href="/gallery">{t("common.retry")}</Link>
          </Button>
        }
      />
    );
  }

  // An item without a photo can only be shown as a labelled placeholder in
  // development; production never renders it.
  const visibleItems = result.data.items.filter(
    (item) => item.photoUrl !== null || nodeEnv !== "production",
  );

  if (visibleItems.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <EmptyState
          title={t("gallery.emptyTitle")}
          description={t("gallery.emptyDescription")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/services">{t("gallery.emptyAction")}</Link>
            </Button>
          }
        />
        {nodeEnv === "production" ? null : <GalleryDevPlaceholders />}
      </div>
    );
  }

  const tags = galleryTags(visibleItems);
  const groups = groupGalleryByTag(visibleItems);

  return (
    <section
      id="gallery-list"
      aria-label={t("gallery.list.heading")}
      className="flex flex-col gap-8"
    >
      {tags.length > 0 ? <GalleryFilters tags={tags} /> : null}

      {groups.map((group) => {
        const headingId =
          group.tag === null ? "gallery-untagged" : tagAnchorId(group.tag, tags.indexOf(group.tag));

        return (
          <section
            key={group.tag ?? "untagged"}
            aria-labelledby={headingId}
            className="flex flex-col gap-3"
          >
            <h2
              id={headingId}
              className={tags.length > 0 ? "font-heading text-h2 text-foreground" : "sr-only"}
            >
              {group.tag ??
                (tags.length > 0 ? t("gallery.groups.untagged") : t("gallery.list.heading"))}
            </h2>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              {group.items.map((item) => (
                <GalleryTile key={item.id} item={item} nodeEnv={nodeEnv} />
              ))}
            </ul>
          </section>
        );
      })}
    </section>
  );
}

/**
 * Tag chips. They are plain in-page anchors, so filtering works without
 * JavaScript, exactly like the services category chips.
 */
export function GalleryFilters({ tags }: { tags: string[] }) {
  return (
    <nav aria-label={t("gallery.filters.label")}>
      <ul className="flex flex-wrap gap-2">
        <li>
          <a
            href="#gallery-list"
            className="inline-flex min-h-touch items-center rounded-lg border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
          >
            {t("gallery.filters.all")}
          </a>
        </li>
        {tags.map((tag, index) => (
          <li key={tag}>
            <a
              href={`#${tagAnchorId(tag, index)}`}
              className="inline-flex min-h-touch items-center rounded-lg border border-ink px-4 text-label text-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted"
            >
              {tag}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function GalleryTile({ item, nodeEnv }: { item: GalleryItem; nodeEnv: string | undefined }) {
  if (item.photoUrl === null) {
    // Production never shows an item without a photo; development labels it.
    if (nodeEnv === "production") {
      return null;
    }

    return (
      <li className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-muted-foreground/60 bg-muted p-3 text-center text-caption text-muted-foreground">
        {t("gallery.devMissingPhoto")}
      </li>
    );
  }

  return (
    <li>
      <figure className="flex flex-col gap-1">
        <div className="relative aspect-square overflow-hidden rounded-lg border border-border bg-muted">
          <Image
            src={item.photoUrl}
            alt={item.alt}
            fill
            sizes="(min-width: 640px) 33vw, 50vw"
            className="object-cover"
          />
        </div>
        {item.tag ? (
          <figcaption className="text-caption text-muted-foreground">{item.tag}</figcaption>
        ) : null}
      </figure>
    </li>
  );
}

/** Development-only, clearly labelled stand-ins; never rendered in production. */
function GalleryDevPlaceholders() {
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {[1, 2, 3, 4].map((number) => (
          <li
            key={number}
            className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-muted-foreground/60 bg-muted p-3 text-center text-caption text-muted-foreground"
          >
            {t("gallery.devTile", { number })}
          </li>
        ))}
      </ul>
      <p className="text-caption text-muted-foreground">{t("gallery.devNote")}</p>
    </div>
  );
}

/** Loading fallback: square tiles at the final aspect ratio, with a text status. */
export function GallerySkeleton() {
  return (
    <section
      aria-busy="true"
      aria-label={t("gallery.list.heading")}
      className="flex flex-col gap-4"
    >
      <p role="status" className="sr-only">
        {t("gallery.loading")}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {[0, 1, 2, 3, 4, 5].map((tile) => (
          <Skeleton key={tile} className="aspect-square w-full rounded-lg" />
        ))}
      </div>
    </section>
  );
}
