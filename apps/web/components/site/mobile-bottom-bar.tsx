"use client";

import { CalendarCheck, MapPin, Phone } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Button } from "@/components/ui/button";
import { t } from "@/lib/messages";
import { shop } from "@/lib/shop";

/**
 * Fixed mobile action bar: Book, Call, Directions (docs/SPEC.md §9).
 * Each action is a 44 px+ target with a visible label; icons are decorative.
 * Hidden from the desktop breakpoint up, where the header carries the actions.
 * The site layout reserves its height (plus the safe-area inset) so it never
 * covers page content.
 *
 * Hidden during the booking flow (docs/UX-JOURNEYS.md §4, A2): /book has its
 * own sticky step bar, and two stacked bottom bars would cover the fields.
 */
export function MobileBottomBar() {
  const pathname = usePathname();

  if (pathname?.startsWith("/book")) {
    return null;
  }

  return (
    <nav
      aria-label={t("site.bottomBar.label")}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="mx-auto grid h-bottom-bar w-full max-w-content grid-cols-3 items-center gap-2 px-gutter">
        <Button asChild size="sm" className="w-full flex-col gap-0.5 px-1">
          <Link href="/book">
            <CalendarCheck aria-hidden="true" />
            {t("site.actions.book")}
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="w-full flex-col gap-0.5 px-1">
          <a href={shop.phoneHref}>
            <Phone aria-hidden="true" />
            {t("site.actions.call")}
          </a>
        </Button>
        <Button asChild variant="ghost" size="sm" className="w-full flex-col gap-0.5 px-1">
          <a href={shop.directionsHref}>
            <MapPin aria-hidden="true" />
            {t("site.actions.directions")}
          </a>
        </Button>
      </div>
    </nav>
  );
}
