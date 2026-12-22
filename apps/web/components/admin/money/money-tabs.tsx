import Link from "next/link";

import { type MoneyTab, moneyTabsForRole } from "@/lib/admin/money";
import type { StaffRole } from "@/lib/admin/roles";
import { t, type MessageKey } from "@/lib/messages";
import { cn } from "@/lib/utils";

/**
 * Money tab navigation (docs/UX-JOURNEYS.md §6.5): Payments, Refunds,
 * Cash-up, Expenses, Commission and Export, filtered to the role.
 *
 * Tabs are plain links so the page stays a server component and each tab can
 * be bookmarked; the active one is marked with `aria-current`, not colour alone.
 */

function tabHref(tab: MoneyTab, day: string, from: string, to: string): string {
  return tab === "commission" || tab === "export"
    ? `/admin/money?tab=${tab}&from=${from}&to=${to}`
    : `/admin/money?tab=${tab}&date=${day}`;
}

export function MoneyTabs({
  role,
  tab,
  day,
  from,
  to,
}: {
  role: StaffRole;
  tab: MoneyTab;
  day: string;
  from: string;
  to: string;
}) {
  return (
    <nav aria-label={t("admin.money.tabs.label")}>
      <ul className="flex snap-x gap-2 overflow-x-auto pb-1">
        {moneyTabsForRole(role).map((item) => (
          <li key={item} className="shrink-0 snap-start">
            <Link
              href={tabHref(item, day, from, to)}
              aria-current={item === tab ? "page" : undefined}
              className={cn(
                "flex min-h-touch items-center rounded-lg border px-4 text-small font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                item === tab
                  ? "border-ink bg-ink text-cream"
                  : "border-border bg-card text-foreground hover:bg-muted",
              )}
            >
              {t(`admin.money.tabs.${item}` as MessageKey)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
