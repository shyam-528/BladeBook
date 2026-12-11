import Link from "next/link";

import { DevPlaceholder } from "@/components/dev-placeholder";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";
import { siteNavLinks } from "@/lib/site-links";

export interface SiteHeaderProps {
  /** NODE_ENV of the running process, for development-only placeholders. */
  nodeEnv: string | undefined;
}

/**
 * Storefront header: 56 px on mobile, 72 px from the desktop breakpoint with
 * the main navigation and the Book now action (docs/UX-JOURNEYS.md §1.5).
 * On mobile the fixed bottom bar carries the primary actions.
 */
export function SiteHeader({ nodeEnv }: SiteHeaderProps) {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-14 w-full max-w-content items-center justify-between gap-4 px-gutter sm:px-gutter-md lg:h-18 lg:px-gutter-lg">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex min-h-touch items-center font-heading text-h3 text-foreground lg:text-h2"
          >
            {shop.name}
          </Link>
          <DevPlaceholder label={t("site.header.logoPlaceholder")} nodeEnv={nodeEnv} />
        </div>

        <nav aria-label={t("site.nav.mainLabel")} className="hidden lg:block">
          <ul className="flex items-center gap-6">
            {siteNavLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="inline-flex min-h-touch min-w-touch items-center rounded-sm text-label text-foreground underline-offset-4 hover:underline"
                >
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <Button asChild size="sm" className="hidden lg:inline-flex">
          <Link href="/book">{t("site.actions.bookNow")}</Link>
        </Button>
      </div>
    </header>
  );
}
