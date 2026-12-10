import { SectionHeading } from "@/components/home/section-heading";
import { t } from "@/lib/messages";

export interface GalleryTeaserProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/**
 * Gallery teaser. No work photos exist yet, and the project forbids stock or
 * generated photos presented as real (docs/SPEC.md §2 rule 3), so outside
 * production this shows labelled placeholder tiles and in production the
 * whole block is hidden (docs/UX-JOURNEYS.md §3.1, §8.2).
 */
export function GalleryTeaser({ nodeEnv }: GalleryTeaserProps) {
  if (nodeEnv === "production") {
    return null;
  }

  return (
    <section aria-labelledby="gallery-heading" className="flex flex-col gap-4">
      <SectionHeading id="gallery-heading" title={t("home.gallery.heading")} />
      <ul className="grid grid-cols-3 gap-2 sm:gap-4">
        {[1, 2, 3].map((number) => (
          <li
            key={number}
            className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-muted-foreground/60 bg-muted p-2 text-center text-caption text-muted-foreground"
          >
            {t("home.gallery.placeholderTile", { number })}
          </li>
        ))}
      </ul>
      <p className="text-caption text-muted-foreground">{t("home.gallery.placeholderNote")}</p>
    </section>
  );
}
