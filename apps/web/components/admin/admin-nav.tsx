"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { areaPath, isAreaActive, navAreasForRole, type StaffRole } from "@/lib/admin/roles";
import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

import { AREA_LABEL_KEYS } from "./area-labels";

/**
 * Role-filtered admin navigation. Hiding an item is a convenience, not the
 * security boundary: each page enforces its own area with the server guard.
 *
 * The active item is marked with aria-current and a background plus weight, so
 * the state is not colour alone. Every item keeps a 44 px touch target.
 */
export function AdminNav({ role }: { role: StaffRole }) {
  const pathname = usePathname();
  const areas = navAreasForRole(role);

  return (
    <nav
      aria-label={t("admin.nav.label")}
      className="border-b border-border bg-background lg:w-60 lg:shrink-0 lg:border-r lg:border-b-0"
    >
      <ul className="flex gap-1 overflow-x-auto px-2 py-2 lg:flex-col lg:px-3 lg:py-4">
        {areas.map((area) => {
          const active = isAreaActive(area, pathname);

          return (
            <li key={area} className="shrink-0 lg:shrink">
              <Link
                href={areaPath(area)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-touch items-center rounded-lg px-3 text-label whitespace-nowrap text-muted-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  active && "bg-muted font-medium text-foreground",
                )}
              >
                {t(AREA_LABEL_KEYS[area])}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
