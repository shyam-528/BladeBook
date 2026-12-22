import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { requireAdminArea } from "@/lib/admin/auth";
import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/messages";
import { formatPaise } from "@/lib/money";
import {
  loadShopSettings,
  type BookingRuleKey,
  type BookingRuleView,
} from "@/lib/server/admin-settings";
import type { ServiceError } from "@/lib/server/errors";
import { shop } from "@/lib/shop";

export const metadata: Metadata = {
  title: t("admin.nav.settings"),
};

export const instant = false;

const RULE_LABEL_KEYS = {
  slot_step_minutes: "admin.settings.rules.slot_step_minutes",
  cleanup_buffer_minutes: "admin.settings.rules.cleanup_buffer_minutes",
  book_ahead_days: "admin.settings.rules.book_ahead_days",
  min_notice_minutes: "admin.settings.rules.min_notice_minutes",
  hold_minutes: "admin.settings.rules.hold_minutes",
  free_cancel_hours: "admin.settings.rules.free_cancel_hours",
  late_grace_minutes: "admin.settings.rules.late_grace_minutes",
  deposit_paise: "admin.settings.rules.deposit_paise",
  deposit_after_no_shows: "admin.settings.rules.deposit_after_no_shows",
  deposit_no_show_window_days: "admin.settings.rules.deposit_no_show_window_days",
  max_upcoming_bookings_per_mobile: "admin.settings.rules.max_upcoming_bookings_per_mobile",
} as const satisfies Record<BookingRuleKey, MessageKey>;

function ruleValue(rule: BookingRuleView): string {
  switch (rule.unit) {
    case "minutes":
      return t("admin.settings.units.minutes", { count: rule.value });
    case "days":
      return t("admin.settings.units.days", { count: rule.value });
    case "hours":
      return t("admin.settings.units.hours", { count: rule.value });
    case "paise":
      return formatPaise(rule.value);
    case "count":
      return t("admin.settings.units.count", { count: rule.value });
  }
}

function updatedLabel(instant: string | null): string | null {
  return instant === null
    ? null
    : t("admin.settings.shop.updated", {
        time: `${formatDateInZone(instant, SHOP_TIME_ZONE)} ${formatTimeInZone(instant, SHOP_TIME_ZONE)}`,
      });
}

function settingsError(error: ServiceError) {
  const forbidden = error.code === "FORBIDDEN";

  return (
    <ErrorState
      title={
        forbidden
          ? t("admin.settings.states.forbiddenTitle")
          : t("admin.settings.states.errorTitle")
      }
      description={
        forbidden
          ? t("admin.settings.states.forbiddenDescription")
          : t("admin.settings.states.errorDescription")
      }
      action={
        forbidden ? undefined : (
          <Button asChild variant="outline">
            <Link href="/admin/settings">{t("admin.settings.states.retry")}</Link>
          </Button>
        )
      }
    />
  );
}

function FactRow({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-b border-border py-2 last:border-0 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 text-caption text-muted-foreground">{term}</dt>
      <dd className="min-w-0 text-small break-words text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Settings (docs/UX-JOURNEYS.md §6.7, docs/SPEC.md §6, §10): a read-only,
 * owner-only view of the shop facts (lib/shop.ts), the timezone and the
 * booking rules stored in `settings`.
 *
 * Editing shop facts, rules, staff accounts and roles is deferred; nothing on
 * this page writes. A missing or invalid settings row shows the SPEC §6
 * default with an explicit "Default" badge, never a silent guess.
 */
export default async function AdminSettingsPage() {
  const actor = await requireAdminArea("settings");
  const result = await loadShopSettings(actor);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-h1 text-foreground sm:text-display">
          {t("admin.settings.title")}
        </h1>
        <p className="max-w-prose text-small text-muted-foreground">
          {t("admin.settings.intro")}
        </p>
      </header>

      {result.status === "error" ? (
        settingsError(result.error)
      ) : (
        <>
          <section
            aria-labelledby="settings-shop-title"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-6"
          >
            <h2 id="settings-shop-title" className="font-heading text-h2 text-foreground">
              {t("admin.settings.shop.title")}
            </h2>
            <dl className="flex flex-col pt-3">
              <FactRow term={t("admin.settings.shop.name")}>{shop.name}</FactRow>
              <FactRow term={t("admin.settings.shop.address")}>{shop.address}</FactRow>
              <FactRow term={t("admin.settings.shop.phone")}>{shop.phoneDisplay}</FactRow>
              <FactRow term={t("admin.settings.shop.hours")}>{shop.hours}</FactRow>
              <FactRow term={t("admin.settings.shop.closedDay")}>{shop.closedDay}</FactRow>
              <FactRow term={t("admin.settings.shop.timezone")}>
                <span className="flex flex-wrap items-center gap-2">
                  <span>{result.data.timeZone}</span>
                  {!result.data.timeZoneStored ? (
                    <Badge variant="muted">{t("admin.settings.shop.timezoneDefault")}</Badge>
                  ) : null}
                </span>
                <span className="block text-caption text-muted-foreground">
                  {t("admin.settings.shop.timezoneHint")}
                </span>
                {updatedLabel(result.data.timeZoneUpdatedAt) === null ? null : (
                  <span className="block text-caption text-muted-foreground">
                    {updatedLabel(result.data.timeZoneUpdatedAt)}
                  </span>
                )}
              </FactRow>
            </dl>
          </section>

          <section
            aria-labelledby="settings-rules-title"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-6"
          >
            <h2 id="settings-rules-title" className="font-heading text-h2 text-foreground">
              {t("admin.settings.rules.title")}
            </h2>
            <p className="max-w-prose pt-1 text-small text-muted-foreground">
              {t("admin.settings.rules.intro")}
            </p>
            <dl className="flex flex-col pt-3">
              {result.data.rules.map((rule) => (
                <FactRow key={rule.key} term={t(RULE_LABEL_KEYS[rule.key])}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{ruleValue(rule)}</span>
                    <Badge variant={rule.source === "stored" ? "outline" : "muted"}>
                      {rule.source === "stored"
                        ? t("admin.settings.rules.sourceStored")
                        : t("admin.settings.rules.sourceDefault")}
                    </Badge>
                  </span>
                  {rule.source === "default" ? (
                    <span className="block text-caption text-muted-foreground">
                      {t("admin.settings.rules.defaultHint")}
                    </span>
                  ) : null}
                  {updatedLabel(rule.updatedAt) === null ? null : (
                    <span className="block text-caption text-muted-foreground">
                      {updatedLabel(rule.updatedAt)}
                    </span>
                  )}
                </FactRow>
              ))}
            </dl>
          </section>

          <p className="rounded-lg border border-dashed border-border bg-muted px-4 py-3 text-small text-muted-foreground">
            {t("admin.settings.readOnlyNote")}
          </p>
        </>
      )}
    </div>
  );
}
