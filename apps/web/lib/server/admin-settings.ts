import type { AdminStaffIdentity } from "@/lib/admin/access";
import { can } from "@/lib/admin/permissions";
import { NO_SHOW_GRACE_MINUTES } from "@/lib/admin/today";
import { listSettingRows } from "@/lib/data/admin-settings";
import { SETTINGS_DEFAULTS } from "@/lib/data/booking";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Read-only shop settings (Phase 6 T8, docs/SPEC.md §6, §10; UX §6.7).
 *
 * The owner sees the configured shop facts (lib/shop.ts), the timezone and the
 * booking rules stored in `settings`, with the SPEC §6 default shown when a row
 * is missing or malformed - never a silently invented value.
 *
 * Editing is deferred: the page has no form and writes nothing, so there is no
 * "edit" permission to enforce yet. When editing arrives it must check an
 * owner-only permission and audit every change.
 */

export type SettingsActor = Pick<AdminStaffIdentity, "role">;

export type SettingUnit = "minutes" | "days" | "hours" | "paise" | "count";

/** Booking rules shown on the settings page, in reading order. */
export const BOOKING_RULE_KEYS = [
  "slot_step_minutes",
  "cleanup_buffer_minutes",
  "book_ahead_days",
  "min_notice_minutes",
  "hold_minutes",
  "free_cancel_hours",
  "late_grace_minutes",
  "deposit_paise",
  "deposit_after_no_shows",
  "deposit_no_show_window_days",
  "max_upcoming_bookings_per_mobile",
] as const;

export type BookingRuleKey = (typeof BOOKING_RULE_KEYS)[number];

interface BookingRuleSpec {
  unit: SettingUnit;
  fallback: number;
}

const BOOKING_RULES: Record<BookingRuleKey, BookingRuleSpec> = {
  slot_step_minutes: { unit: "minutes", fallback: SETTINGS_DEFAULTS.slotStepMinutes },
  cleanup_buffer_minutes: { unit: "minutes", fallback: SETTINGS_DEFAULTS.cleanupBufferMinutes },
  book_ahead_days: { unit: "days", fallback: SETTINGS_DEFAULTS.bookAheadDays },
  min_notice_minutes: { unit: "minutes", fallback: SETTINGS_DEFAULTS.minNoticeMinutes },
  hold_minutes: { unit: "minutes", fallback: SETTINGS_DEFAULTS.holdMinutes },
  free_cancel_hours: { unit: "hours", fallback: SETTINGS_DEFAULTS.freeCancelHours },
  late_grace_minutes: { unit: "minutes", fallback: NO_SHOW_GRACE_MINUTES },
  deposit_paise: { unit: "paise", fallback: SETTINGS_DEFAULTS.depositPaise },
  deposit_after_no_shows: { unit: "count", fallback: SETTINGS_DEFAULTS.depositAfterNoShows },
  deposit_no_show_window_days: {
    unit: "days",
    fallback: SETTINGS_DEFAULTS.depositNoShowWindowDays,
  },
  max_upcoming_bookings_per_mobile: {
    unit: "count",
    fallback: SETTINGS_DEFAULTS.maxUpcomingBookingsPerMobile,
  },
};

export interface BookingRuleView {
  key: BookingRuleKey;
  value: number;
  unit: SettingUnit;
  /** `stored`: the settings row had a valid number; `default`: SPEC §6 value. */
  source: "stored" | "default";
  /** When the stored row was last changed, or null for a default. */
  updatedAt: string | null;
}

export interface ShopSettingsView {
  timeZone: string;
  timeZoneStored: boolean;
  timeZoneUpdatedAt: string | null;
  rules: BookingRuleView[];
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Only the owner can open Settings.", 403),
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Settings are unavailable right now. Please try again.",
      503,
    ),
  };
}

/** A stored setting is only trusted when it is a finite non-negative number. */
function storedNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export async function loadShopSettings(
  actor: SettingsActor,
): Promise<ServiceResult<ShopSettingsView>> {
  if (!can(actor.role, "settings.view")) {
    return forbidden();
  }

  const rows = await listSettingRows();

  if (rows.status === "error") {
    return unavailable();
  }

  const byKey = new Map(rows.data.map((row) => [row.key, row] as const));
  const timeZoneRow = byKey.get("timezone");
  const storedTimeZone =
    typeof timeZoneRow?.value === "string" && timeZoneRow.value.trim() !== ""
      ? timeZoneRow.value.trim()
      : null;

  return {
    status: "ok",
    data: {
      timeZone: storedTimeZone ?? SETTINGS_DEFAULTS.timeZone,
      timeZoneStored: storedTimeZone !== null,
      timeZoneUpdatedAt: storedTimeZone === null ? null : (timeZoneRow?.updatedAt ?? null),
      rules: BOOKING_RULE_KEYS.map((key) => {
        const spec = BOOKING_RULES[key];
        const row = byKey.get(key);
        const stored = storedNumber(row?.value);

        return stored === null
          ? {
              key,
              value: spec.fallback,
              unit: spec.unit,
              source: "default",
              updatedAt: null,
            }
          : {
              key,
              value: stored,
              unit: spec.unit,
              source: "stored",
              updatedAt: row?.updatedAt ?? null,
            };
      }),
    },
  };
}
