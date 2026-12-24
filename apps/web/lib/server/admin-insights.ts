import type { AdminStaffIdentity } from "@/lib/admin/access";
import { canViewInsights, MAX_INSIGHTS_RANGE_DAYS } from "@/lib/admin/insights";
import { SHOP_TIME_ZONE, dayWindow } from "@/lib/admin/today";
import {
  dayKeysBetween,
  countBookings,
  summariseChairUtilisation,
  summariseNoShowRate,
  summarisePeakHours,
  summariseRepeatRate,
  summariseRevenue,
  type ChairUtilisationSummary,
  type NoShowRateSummary,
  type PeakHoursSummary,
  type RepeatRateSummary,
  type RevenueSummary,
} from "@/lib/domain/insights";
import { loadInsightsRows } from "@/lib/data/admin-insights";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Insights services (Phase 6 T7, docs/SPEC.md §10, UX §6.6).
 *
 * The actor comes from `requireAdminArea("insights")`; this module re-checks
 * the owner-only rule before reading anything, the same belt-and-braces
 * pattern as the other admin services. Every metric is computed here on the
 * server from stored rows - the page only formats the result.
 */

export type InsightsActor = Pick<AdminStaffIdentity, "role">;

export interface InsightsView {
  from: string;
  to: string;
  /** Inclusive shop days in the range. */
  days: number;
  timeZone: string;
  /** False when the range recorded no appointments, payments or refunds. */
  hasAnyData: boolean;
  bookingsCount: number;
  revenue: RevenueSummary;
  utilisation: ChairUtilisationSummary;
  repeat: RepeatRateSummary;
  noShow: NoShowRateSummary;
  peakHours: PeakHoursSummary;
}

function ok<T>(data: T): ServiceResult<T> {
  return { status: "ok", data };
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Only the owner can see Insights.", 403),
  };
}

function validation(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("VALIDATION_ERROR", "That date range is not valid.", 400),
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Insights are unavailable right now. Please try again.",
      503,
    ),
  };
}

/**
 * The five Insights metrics for one shop-day range (inclusive day keys).
 *
 * Every query uses the UTC window of those shop days (Asia/Kolkata), so a
 * record just after local midnight is counted on the right day.
 */
export async function loadInsights(
  actor: InsightsActor,
  from: string,
  to: string,
): Promise<ServiceResult<InsightsView>> {
  if (!canViewInsights(actor.role)) {
    return forbidden();
  }

  const days = dayKeysBetween(from, to);

  if (days.length === 0 || days.length > MAX_INSIGHTS_RANGE_DAYS) {
    return validation();
  }

  const start = dayWindow(from);
  const end = dayWindow(to);

  if (start === null || end === null) {
    return validation();
  }

  const loaded = await loadInsightsRows(start.startsAt, end.endsAt, from, to);

  if (loaded.status === "error") {
    return unavailable();
  }

  const rows = loaded.data;
  const shared = { fromDay: from, toDay: to, timeZone: SHOP_TIME_ZONE };

  return ok({
    from,
    to,
    days: days.length,
    bookingsCount: countBookings(rows.appointments),
    timeZone: SHOP_TIME_ZONE,
    hasAnyData: rows.appointments.length > 0 || rows.payments.length > 0 || rows.refunds.length > 0,
    revenue: summariseRevenue({
      ...shared,
      payments: rows.payments,
      refunds: rows.refunds,
    }),
    utilisation: summariseChairUtilisation({
      ...shared,
      staff: rows.staff,
      workingHours: rows.workingHours,
      holidays: rows.holidays,
      appointments: rows.appointments.map((row) => ({
        staffId: row.staffId,
        startsAt: row.startsAt,
        durationMinutes: row.durationMinutes,
        status: row.status,
      })),
    }),
    repeat: summariseRepeatRate({
      ...shared,
      appointments: rows.appointments.map((row) => ({
        customerId: row.customerId,
        status: row.status,
        startsAt: row.startsAt,
      })),
    }),
    noShow: summariseNoShowRate({
      ...shared,
      lateCancelWindowMinutes: rows.freeCancelHours * 60,
      appointments: rows.appointments.map((row) => ({
        status: row.status,
        startsAt: row.startsAt,
        cancelledAt: row.cancelledAt,
      })),
    }),
    peakHours: summarisePeakHours({
      ...shared,
      appointments: rows.appointments.map((row) => ({
        status: row.status,
        startsAt: row.startsAt,
      })),
    }),
  });
}
