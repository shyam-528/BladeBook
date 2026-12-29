"use client";
import Link from "next/link";
import Image from "next/image";
import { SectionHeading } from "@/components/home/section-heading";
import { useT } from "@/lib/messages/customer";

export interface GalleryTeaserProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/** Link to the labelled sample set, separate from consented work. */
export function GalleryTeaser({ nodeEnv }: GalleryTeaserProps) {
  const t = useT();
  if (nodeEnv === "production") {
    return null;
  }

  return (
    <section aria-labelledby="gallery-heading" className="flex flex-col gap-4">
      <SectionHeading id="gallery-heading" title={t("home.gallery.heading")} />
      <Link href="/gallery" className="gallery-preview">
        {["beard", "profile", "cut"].map((slug) => (
          <Image key={slug} width={190} height={136} src={"/barber/" + slug + ".jpg"} alt="" />
        ))}
        <span>{t("gallery.samples.visit")} →</span>
      </Link>
      <p className="text-caption text-muted-foreground">{t("home.gallery.placeholderNote")}</p>
    </section>
  );
}
