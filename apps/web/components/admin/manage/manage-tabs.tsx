"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { t } from "@/lib/messages";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/admin/manage/services", labelKey: "admin.manage.tabs.services" },
  { href: "/admin/manage/staff", labelKey: "admin.manage.tabs.staff" },
  { href: "/admin/manage/hours", labelKey: "admin.manage.tabs.hours" },
  { href: "/admin/manage/time-off", labelKey: "admin.manage.tabs.timeOff" },
  { href: "/admin/manage/holidays", labelKey: "admin.manage.tabs.holidays" },
  { href: "/admin/manage/coupons", labelKey: "admin.manage.tabs.coupons" },
  { href: "/admin/manage/inventory", labelKey: "admin.manage.tabs.inventory" },
  { href: "/admin/manage/gallery", labelKey: "admin.manage.tabs.gallery" },
] as const;

/**
 * Manage tabs (docs/UX-JOURNEYS.md §6.2). The active tab is marked with
 * aria-current plus weight and background, not colour alone; each link keeps a
 * 44 px target and the row scrolls horizontally at 360 px.
 */
export function ManageTabs() {
  const pathname = usePathname();

  return (
    <nav aria-label={t("admin.manage.tabs.label")} className="border-b border-border">
      <ul className="flex gap-1 overflow-x-auto pb-1">
        {TABS.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);

          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-touch items-center rounded-lg px-3 text-label whitespace-nowrap text-muted-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  active && "bg-muted font-medium text-foreground",
                )}
              >
                {t(tab.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
