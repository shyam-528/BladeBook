import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the Insights admin area (Phase 6 T7, docs/SPEC.md §10).
 *
 * Every read goes through the signed-in staff member's Supabase client, so
 * row-level security stays the second line of defence behind the owner-only
 * check in lib/server/admin-insights.ts. The service role is never used here.
 *
 * ## Why batched reads instead of SQL aggregates
 *
 * PostgREST has no GROUP BY: even where the optional aggregate functions are
 * enabled, a request can sum one column but cannot return a sum per day, per
 * hour, per barber or per customer. Grouping therefore has to happen
 * somewhere. These reads select only the columns each metric needs, over a
 * range capped at MAX_INSIGHTS_RANGE_DAYS (366), and are paged with `.range()`
 * so the PostgREST row limit never truncates a result silently. The pure
 * grouping then lives in lib/domain/insights.ts where it is unit tested.
 * Pushing it into SQL would need new database functions, which cannot be
 * verified while the local database is stopped.
 *
 * Money stays integer paise and timestamps stay ISO strings in UTC.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

/** SPEC §6 default when the setting is missing (same value as lib/data/booking). */
const DEFAULT_FREE_CANCEL_HOURS = 2;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

export interface InsightsPaymentRow {
  amountPaise: number;
  status: string;
  capturedAt: string | null;
  createdAt: string;
}

export interface InsightsRefundRow {
  amountPaise: number;
  status: string;
  processedAt: string | null;
  createdAt: string;
}

export interface InsightsAppointmentRow {
  id: string;
  staffId: string;
  customerId: string;
  status: string;
  startsAt: string;
  durationMinutes: number;
  cancelledAt: string | null;
}

export interface InsightsStaffRow {
  id: string;
  displayName: string;
}

export interface InsightsWorkingHoursRow {
  staffId: string | null;
  weekday: number;
  opensAt: string;
  closesAt: string;
}

export interface InsightsHolidayRow {
  date: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface InsightsRows {
  payments: InsightsPaymentRow[];
  refunds: InsightsRefundRow[];
  appointments: InsightsAppointmentRow[];
  /** Active staff who take appointments (the chairs). */
  staff: InsightsStaffRow[];
  workingHours: InsightsWorkingHoursRow[];
  holidays: InsightsHolidayRow[];
  /** The free-cancellation window from settings (hours); SPEC §6 default 2. */
  freeCancelHours: number;
}

type PaymentDbRow = {
  amount_paise: number;
  status: string;
  captured_at: string | null;
  created_at: string;
};

type RefundDbRow = {
  amount_paise: number;
  status: string;
  processed_at: string | null;
  created_at: string;
};

type AppointmentDbRow = {
  id: string;
  staff_id: string;
  customer_id: string;
  status: string;
  starts_at: string;
  duration_minutes: number;
  cancelled_at: string | null;
};

type StaffDbRow = { id: string; display_name: string };

type WorkingHoursDbRow = {
  staff_id: string | null;
  weekday: number;
  opens_at: string;
  closes_at: string;
};

type HolidayDbRow = {
  holiday_date: string;
  is_closed: boolean;
  opens_at: string | null;
  closes_at: string | null;
};

// ---------------------------------------------------------------------------
// Paging
// ---------------------------------------------------------------------------

/** The PostgREST page size; also the server's default row limit. */
export const INSIGHTS_PAGE_SIZE = 1000;

/** A range of 366 days for one shop fits well inside this; fail, never truncate. */
const MAX_PAGES = 50;

interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

/**
 * Reads every page of a query. Returns null on a query error or when the
 * result would exceed MAX_PAGES, so a caller shows an error instead of a
 * silently partial total.
 */
async function readAll<T>(
  read: (offset: number, limit: number) => PromiseLike<PageResult<T>>,
): Promise<T[] | null> {
  const rows: T[] = [];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const offset = page * INSIGHTS_PAGE_SIZE;
    const { data, error } = await read(offset, INSIGHTS_PAGE_SIZE);

    if (error) {
      return null;
    }

    const batch = data ?? [];

    rows.push(...batch);

    if (batch.length < INSIGHTS_PAGE_SIZE) {
      return rows;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const PAYMENT_COLUMNS = "amount_paise, status, captured_at, created_at";
const REFUND_COLUMNS = "amount_paise, status, processed_at, created_at";
const APPOINTMENT_COLUMNS =
  "id, staff_id, customer_id, status, starts_at, duration_minutes, cancelled_at";

/**
 * Everything the five Insights metrics need for one shop-day range:
 * captured payments, refunds, appointments, the bookable staff, working hours
 * and holidays.
 *
 * The window is `[fromIso, toIso)` - shop-local midnight to midnight - and
 * every query filters on the instant column of its own metric. One failed
 * query fails the whole load rather than showing a half total.
 */
export async function loadInsightsRows(
  fromIso: string,
  toIso: string,
  fromDay: string,
  toDay: string,
): Promise<DataResult<InsightsRows>> {
  let client: SupabaseClient | null = null;

  try {
    client = await staffClient();
  } catch {
    return FAILED;
  }

  if (!client) {
    return FAILED;
  }

  try {
    const [payments, refunds, appointments, staff, workingHours, holidays, cancelSetting] =
      await Promise.all([
        readAll<PaymentDbRow>((offset, limit) =>
          client
            .from("payments")
            .select(PAYMENT_COLUMNS)
            .gte("captured_at", fromIso)
            .lt("captured_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAll<RefundDbRow>((offset, limit) =>
          client
            .from("refunds")
            .select(REFUND_COLUMNS)
            .gte("processed_at", fromIso)
            .lt("processed_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAll<AppointmentDbRow>((offset, limit) =>
          client
            .from("appointments")
            .select(APPOINTMENT_COLUMNS)
            .gte("starts_at", fromIso)
            .lt("starts_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        client
          .from("staff")
          .select("id, display_name")
          .eq("is_active", true)
          .eq("is_bookable", true)
          .order("sort_order", { ascending: true }),
        client
          .from("working_hours")
          .select("staff_id, weekday, opens_at, closes_at")
          .eq("is_active", true)
          .order("weekday", { ascending: true })
          .order("opens_at", { ascending: true }),
        client
          .from("holidays")
          .select("holiday_date, is_closed, opens_at, closes_at")
          .gte("holiday_date", fromDay)
          .lte("holiday_date", toDay)
          .order("holiday_date", { ascending: true }),
        client.from("settings").select("key, value").eq("key", "free_cancel_hours").maybeSingle(),
      ]);

    if (
      payments === null ||
      refunds === null ||
      appointments === null ||
      staff.error ||
      workingHours.error ||
      holidays.error ||
      cancelSetting.error
    ) {
      return FAILED;
    }

    const cancelHours = (cancelSetting.data as { value: unknown } | null)?.value;
    const freeCancelHours =
      typeof cancelHours === "number" && Number.isFinite(cancelHours) && cancelHours >= 0
        ? cancelHours
        : DEFAULT_FREE_CANCEL_HOURS;

    return ok({
      payments: payments.map((row) => ({
        amountPaise: row.amount_paise,
        status: row.status,
        capturedAt: row.captured_at,
        createdAt: row.created_at,
      })),
      refunds: refunds.map((row) => ({
        amountPaise: row.amount_paise,
        status: row.status,
        processedAt: row.processed_at,
        createdAt: row.created_at,
      })),
      appointments: appointments.map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        customerId: row.customer_id,
        status: row.status,
        startsAt: row.starts_at,
        durationMinutes: row.duration_minutes,
        cancelledAt: row.cancelled_at,
      })),
      staff: ((staff.data ?? []) as StaffDbRow[]).map((row) => ({
        id: row.id,
        displayName: row.display_name,
      })),
      workingHours: ((workingHours.data ?? []) as WorkingHoursDbRow[]).map((row) => ({
        staffId: row.staff_id,
        weekday: row.weekday,
        opensAt: row.opens_at,
        closesAt: row.closes_at,
      })),
      holidays: ((holidays.data ?? []) as HolidayDbRow[]).map((row) => ({
        date: row.holiday_date,
        isClosed: row.is_closed,
        opensAt: row.opens_at,
        closesAt: row.closes_at,
      })),
      freeCancelHours,
    });
  } catch {
    return FAILED;
  }
}
