import { addDays } from "@/lib/datetime";
import { dayKeysBetween } from "@/lib/domain/insights";
import { isDayKey } from "@/lib/domain/reconcile";

import { firstSearchParam } from "./search-params";
import { can } from "./permissions";
import type { StaffRole } from "./roles";

/**
 * Pure rules for the Insights admin area (Phase 6 T7, docs/SPEC.md §10,
 * docs/UX-JOURNEYS.md §6.6).
 *
 * The range parser and the role check live here; the metric arithmetic is in
 * lib/domain/insights.ts and the data access in lib/data/admin-insights.ts.
 * Nothing in this chain recomputes a number in the browser.
 */

// ---------------------------------------------------------------------------
// Role
// ---------------------------------------------------------------------------

/**
 * Insights is owner-only (UX §6.0/§6.6 matrix, SPEC §10). The page guard
 * enforces it; the service re-checks before reading data.
 */
export function canViewInsights(role: StaffRole): boolean {
  return can(role, "insights.view");
}

// ---------------------------------------------------------------------------
// Range
// ---------------------------------------------------------------------------

/** Quick ranges offered by the form, in days. */
export const INSIGHTS_PRESETS = [7, 30, 90] as const;

export type InsightsPreset = (typeof INSIGHTS_PRESETS)[number];

export const DEFAULT_INSIGHTS_PRESET: InsightsPreset = 7;

/** A year plus a day: the same cap as Money, so a URL cannot ask for a decade. */
export const MAX_INSIGHTS_RANGE_DAYS = 366;

export function isInsightsPreset(value: unknown): value is InsightsPreset {
  return typeof value === "string" && INSIGHTS_PRESETS.some((days) => String(days) === value);
}

/** The last `days` shop days ending today (inclusive). */
export function presetRange(days: InsightsPreset, today: string): { from: string; to: string } {
  return { from: addDays(today, -(days - 1)), to: today };
}

export interface InsightsRange {
  from: string;
  to: string;
  /** The quick range the URL asked for, or null for a custom range. */
  preset: InsightsPreset | null;
  /** Why the URL range was rejected and the default shown instead. */
  problem: "invalid" | "order" | "tooLong" | null;
}

function defaultRange(today: string, problem: InsightsRange["problem"]): InsightsRange {
  return {
    ...presetRange(DEFAULT_INSIGHTS_PRESET, today),
    preset: DEFAULT_INSIGHTS_PRESET,
    problem,
  };
}

/**
 * The range from the URL:
 * - no from/to: the `range` quick range (7, 30 or 90 days ending today);
 * - from and to: a custom range, at most MAX_INSIGHTS_RANGE_DAYS days.
 *
 * A missing, malformed, reversed or too long custom range is reported and
 * replaced by the default 7 days, so no query ever runs on a guess.
 */
export function parseInsightsRange(
  params: {
    range?: string | string[];
    from?: string | string[];
    to?: string | string[];
  },
  today: string,
): InsightsRange {
  const rangeRaw = firstSearchParam(params.range);
  const fromRaw = firstSearchParam(params.from);
  const toRaw = firstSearchParam(params.to);

  if (fromRaw === "" && toRaw === "") {
    const preset =
      INSIGHTS_PRESETS.find((days) => String(days) === rangeRaw) ?? DEFAULT_INSIGHTS_PRESET;

    return { ...presetRange(preset, today), preset, problem: null };
  }

  if (!isDayKey(fromRaw) || !isDayKey(toRaw)) {
    return defaultRange(today, "invalid");
  }

  if (fromRaw > toRaw) {
    return defaultRange(today, "order");
  }

  const days = dayKeysBetween(fromRaw, toRaw).length;

  if (days === 0 || days > MAX_INSIGHTS_RANGE_DAYS) {
    return defaultRange(today, "tooLong");
  }

  return { from: fromRaw, to: toRaw, preset: null, problem: null };
}

/** Link to a quick range. */
export function presetHref(days: InsightsPreset): string {
  return `/admin/insights?range=${days}`;
}

/** Link back to the same range (the retry action of an error state). */
export function rangeHref(range: Pick<InsightsRange, "from" | "to">): string {
  return `/admin/insights?from=${range.from}&to=${range.to}`;
}
