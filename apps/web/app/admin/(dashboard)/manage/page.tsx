import type { Metadata } from "next";
import Link from "next/link";

import { requireAdminArea } from "@/lib/admin/auth";
import { t, type MessageKey } from "@/lib/messages";

export const metadata: Metadata = {
  title: t("admin.manage.hub.title"),
};

export const instant = false;

const SECTIONS: readonly {
  href: string;
  titleKey: MessageKey;
  descriptionKey: MessageKey;
}[] = [
  {
    href: "/admin/manage/services",
    titleKey: "admin.manage.tabs.services",
    descriptionKey: "admin.manage.hub.servicesDescription",
  },
  {
    href: "/admin/manage/staff",
    titleKey: "admin.manage.tabs.staff",
    descriptionKey: "admin.manage.hub.staffDescription",
  },
  {
    href: "/admin/manage/hours",
    titleKey: "admin.manage.tabs.hours",
    descriptionKey: "admin.manage.hub.hoursDescription",
  },
  {
    href: "/admin/manage/time-off",
    titleKey: "admin.manage.tabs.timeOff",
    descriptionKey: "admin.manage.hub.timeOffDescription",
  },
  {
    href: "/admin/manage/holidays",
    titleKey: "admin.manage.tabs.holidays",
    descriptionKey: "admin.manage.hub.holidaysDescription",
  },
  {
    href: "/admin/manage/coupons",
    titleKey: "admin.manage.tabs.coupons",
    descriptionKey: "admin.manage.hub.couponsDescription",
  },
  {
    href: "/admin/manage/inventory",
    titleKey: "admin.manage.tabs.inventory",
    descriptionKey: "admin.manage.hub.inventoryDescription",
  },
  {
    href: "/admin/manage/gallery",
    titleKey: "admin.manage.tabs.gallery",
    descriptionKey: "admin.manage.hub.galleryDescription",
  },
];

/** Manage hub (docs/UX-JOURNEYS.md §6.2): links to every tab. Owner only. */
export default async function AdminManagePage() {
  await requireAdminArea("manage");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.manage.hub.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.manage.hub.intro")}
        </p>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2">
        {SECTIONS.map((section) => (
          <li key={section.href}>
            <Link
              href={section.href}
              className="flex min-h-touch flex-col gap-1 rounded-xl border border-border bg-card p-4 text-card-foreground transition-colors duration-[var(--duration-fast)] hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="font-heading text-h3 text-foreground">{t(section.titleKey)}</span>
              <span className="text-small text-muted-foreground">
                {t(section.descriptionKey)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
