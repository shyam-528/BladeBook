import { UPCOMING_BOOKING_STATUSES } from "@/lib/domain/policies";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Booking data layer (Phase 3 T2).
 *
 * Public catalogue data (service, bookable staff, skills, hours, holidays)
 * goes through the anon-key client so row-level security stays in force.
 * Private data (settings, time off, other customers' appointments) and every
 * write needs the service-role client, which is server-only
 * (lib/supabase/admin.ts).
 *
 * Rows are mapped to camelCase records; money stays integer paise and
 * timestamps stay ISO strings in UTC (docs/SPEC.md §5).
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

/** SPEC §6 defaults, used when a settings row is missing or malformed. */
export const SETTINGS_DEFAULTS = {
  timeZone: "Asia/Kolkata",
  slotStepMinutes: 15,
  cleanupBufferMinutes: 5,
  bookAheadDays: 30,
  minNoticeMinutes: 30,
  holdMinutes: 5,
  freeCancelHours: 2,
  depositPaise: 10000,
  depositAfterNoShows: 2,
  depositNoShowWindowDays: 90,
  waitlistClaimMinutes: 15,
  maxUpcomingBookingsPerMobile: 2,
  /** Collect the full price before confirming; off means "pay at shop". */
  prepayRequired: false,
} as const;

/** Reserved mobile for the placeholder customer of anonymous holds. */
export const GUEST_HOLD_MOBILE = "0000000000";
export const GUEST_HOLD_NAME = "Guest (online hold)";

export interface ServiceRecord {
  id: string;
  slug: string;
  name: string;
  pricePaise: number;
  durationMinutes: number;
}

export interface StaffRecord {
  id: string;
  displayName: string;
}

export interface StaffServiceRecord {
  staffId: string;
  serviceId: string;
}

export interface WorkingHoursRecord {
  staffId: string | null;
  weekday: number;
  opensAt: string;
  closesAt: string;
}

export interface TimeOffRecord {
  staffId: string;
  startsAt: string;
  endsAt: string;
}

export interface HolidayRecord {
  date: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface BusyAppointmentRecord {
  staffId: string;
  startsAt: string;
  blockedUntil: string;
  status: string;
  holdExpiresAt: string | null;
}

export interface BookingSettings {
  timeZone: string;
  slotStepMinutes: number;
  cleanupBufferMinutes: number;
  bookAheadDays: number;
  minNoticeMinutes: number;
  holdMinutes: number;
  /** Free cancel or reschedule until this many hours before the start. */
  freeCancelHours: number;
  /** Deposit in paise, charged when the no-show policy applies. */
  depositPaise: number;
  /** No-shows inside the window that make a deposit required. */
  depositAfterNoShows: number;
  /** No-show lookback window in days. */
  depositNoShowWindowDays: number;
  /** How long a waitlist offer holds the freed slot (developer decision: 15). */
  waitlistClaimMinutes: number;
  /** Upcoming bookings one mobile number may have at once (SPEC §6: 2). */
  maxUpcomingBookingsPerMobile: number;
  /** Collect the full price before confirming (settings `prepay_required`). */
  prepayRequired: boolean;
}

/** The statuses that occupy a chair (SPEC §5 exclusion constraint predicate). */
export const ACTIVE_APPOINTMENT_STATUSES = UPCOMING_BOOKING_STATUSES;

type ServiceRow = {
  id: string;
  slug: string;
  name: string;
  price_paise: number;
  duration_minutes: number;
};

type StaffRow = { id: string; display_name: string };
type StaffServiceRow = { staff_id: string; service_id: string };
type WorkingHoursRow = {
  staff_id: string | null;
  weekday: number;
  opens_at: string;
  closes_at: string;
};
type TimeOffRow = { staff_id: string; starts_at: string; ends_at: string };
type HolidayRow = {
  holiday_date: string;
  is_closed: boolean;
  opens_at: string | null;
  closes_at: string | null;
};
type BusyRow = {
  staff_id: string;
  starts_at: string;
  blocked_until: string;
  status: string;
  hold_expires_at: string | null;
};
type SettingRow = { key: string; value: unknown };
type AppointmentRow = {
  id: string;
  status: string;
  manage_token_hash: string;
  hold_expires_at: string | null;
};

/** Published, active service by id or slug, or null when it does not exist. */
export async function findPublishedService(
  serviceRef: string,
): Promise<DataResult<ServiceRecord | null>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const column = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      serviceRef,
    )
      ? "id"
      : "slug";
    const { data, error } = await client
      .from("services")
      .select("id, slug, name, price_paise, duration_minutes")
      .eq("is_published", true)
      .eq("is_active", true)
      .eq(column, serviceRef)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as ServiceRow;

    return ok({
      id: row.id,
      slug: row.slug,
      name: row.name,
      pricePaise: row.price_paise,
      durationMinutes: row.duration_minutes,
    });
  } catch {
    return FAILED;
  }
}

/** Active, bookable staff from the public view, in display order. */
export async function listBookableStaff(): Promise<DataResult<StaffRecord[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("staff_public")
      .select("id, display_name")
      .order("sort_order", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as StaffRow[]).map((row) => ({ id: row.id, displayName: row.display_name })),
    );
  } catch {
    return FAILED;
  }
}

/** Barber -> service skills visible to the public. */
export async function listStaffServices(): Promise<DataResult<StaffServiceRecord[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client.from("staff_services").select("staff_id, service_id");

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as StaffServiceRow[]).map((row) => ({
        staffId: row.staff_id,
        serviceId: row.service_id,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** Active working hours: staff-specific rows and shop-wide rows (staff_id null). */
export async function listWorkingHours(): Promise<DataResult<WorkingHoursRecord[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("working_hours")
      .select("staff_id, weekday, opens_at, closes_at")
      .eq("is_active", true)
      .order("weekday", { ascending: true })
      .order("opens_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as WorkingHoursRow[]).map((row) => ({
        staffId: row.staff_id,
        weekday: row.weekday,
        opensAt: row.opens_at,
        closesAt: row.closes_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export async function listHolidays(): Promise<DataResult<HolidayRecord[]>> {
  const client = getSupabaseServerClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("holidays")
      .select("holiday_date, is_closed, opens_at, closes_at")
      .order("holiday_date", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as HolidayRow[]).map((row) => ({
        date: row.holiday_date,
        isClosed: row.is_closed,
        opensAt: row.opens_at,
        closesAt: row.closes_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** Time off overlapping the instant range (private: needs the service role). */
export async function listTimeOff(
  fromIso: string,
  toIso: string,
): Promise<DataResult<TimeOffRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("time_off")
      .select("staff_id, starts_at, ends_at")
      .lt("starts_at", toIso)
      .gt("ends_at", fromIso);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as TimeOffRow[]).map((row) => ({
        staffId: row.staff_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/**
 * Active appointments overlapping the instant range. Includes held rows whose
 * hold has not expired; callers filter stale holds with `hold_expires_at`.
 * Pass `excludeAppointmentId` when rescheduling one: its own interval must not
 * block the new time.
 */
export async function listBusyAppointments(
  fromIso: string,
  toIso: string,
  excludeAppointmentId?: string,
): Promise<DataResult<BusyAppointmentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    let query = admin
      .from("appointments")
      .select("staff_id, starts_at, blocked_until, status, hold_expires_at")
      .in("status", [...ACTIVE_APPOINTMENT_STATUSES])
      .lt("starts_at", toIso)
      .gt("blocked_until", fromIso);

    if (excludeAppointmentId !== undefined) {
      query = query.neq("id", excludeAppointmentId);
    }

    const { data, error } = await query;

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as BusyRow[]).map((row) => ({
        staffId: row.staff_id,
        startsAt: row.starts_at,
        blockedUntil: row.blocked_until,
        status: row.status,
        holdExpiresAt: row.hold_expires_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

function numberSetting(settings: Map<string, unknown>, key: string, fallback: number): number {
  const value = settings.get(key);

  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Editable shop settings with SPEC §6 defaults for missing rows. */
export async function getBookingSettings(): Promise<DataResult<BookingSettings>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.from("settings").select("key, value");

    if (error) {
      return FAILED;
    }

    const rows = (data ?? []) as SettingRow[];
    const settings = new Map(rows.map((row) => [row.key, row.value]));
    const timezone = settings.get("timezone");

    return ok({
      timeZone:
        typeof timezone === "string" && timezone.length > 0 ? timezone : SETTINGS_DEFAULTS.timeZone,
      slotStepMinutes: Math.max(
        1,
        numberSetting(settings, "slot_step_minutes", SETTINGS_DEFAULTS.slotStepMinutes),
      ),
      cleanupBufferMinutes: numberSetting(
        settings,
        "cleanup_buffer_minutes",
        SETTINGS_DEFAULTS.cleanupBufferMinutes,
      ),
      bookAheadDays: numberSetting(settings, "book_ahead_days", SETTINGS_DEFAULTS.bookAheadDays),
      minNoticeMinutes: numberSetting(
        settings,
        "min_notice_minutes",
        SETTINGS_DEFAULTS.minNoticeMinutes,
      ),
      holdMinutes: Math.max(
        1,
        numberSetting(settings, "hold_minutes", SETTINGS_DEFAULTS.holdMinutes),
      ),
      freeCancelHours: numberSetting(
        settings,
        "free_cancel_hours",
        SETTINGS_DEFAULTS.freeCancelHours,
      ),
      depositPaise: numberSetting(settings, "deposit_paise", SETTINGS_DEFAULTS.depositPaise),
      depositAfterNoShows: Math.max(
        1,
        numberSetting(settings, "deposit_after_no_shows", SETTINGS_DEFAULTS.depositAfterNoShows),
      ),
      depositNoShowWindowDays: Math.max(
        1,
        numberSetting(
          settings,
          "deposit_no_show_window_days",
          SETTINGS_DEFAULTS.depositNoShowWindowDays,
        ),
      ),
      waitlistClaimMinutes: Math.max(
        1,
        numberSetting(settings, "waitlist_claim_minutes", SETTINGS_DEFAULTS.waitlistClaimMinutes),
      ),
      maxUpcomingBookingsPerMobile: Math.max(
        1,
        numberSetting(
          settings,
          "max_upcoming_bookings_per_mobile",
          SETTINGS_DEFAULTS.maxUpcomingBookingsPerMobile,
        ),
      ),
      prepayRequired: settings.get("prepay_required") === true,
    });
  } catch {
    return FAILED;
  }
}

/**
 * Marks every held appointment whose hold expired as `expired` (the schema
 * allows held -> expired), so it stops blocking the chair and stops counting
 * as a booking. A5: the same statement is safe to run concurrently - the
 * `status = 'held'` filter means a second run only sees rows the first one has
 * already changed, and a row is never transitioned twice.
 *
 * Returns how many rows this call released.
 */
export async function expireStaleHolds(nowIso: string): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({ status: "expired" })
      .eq("status", "held")
      .lte("hold_expires_at", nowIso)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length);
  } catch {
    return FAILED;
  }
}

export interface HoldRowInput {
  customerId: string;
  staffId: string;
  startsAt: string;
  blockedUntil: string;
  durationMinutes: number;
  pricePaise: number;
  holdExpiresAt: string;
  manageTokenHash: string;
}

export type InsertHoldOutcome =
  | { status: "ok"; id: string }
  | { status: "conflict" }
  | { status: "token_collision" }
  /** The database was busy (deadlock, timeout, pool exhausted): try again. */
  | { status: "transient" }
  | { status: "error" };

const DB_ATTEMPTS = 3;

/**
 * SQLSTATEs and PostgREST codes that mean "the database was busy", never
 * "the request is wrong": a deadlock victim (40P01), a serialization failure
 * (40001), a statement timeout (57014), a lock that could not be taken
 * (55P03), a connection problem (08xxx, 53300) or PostgREST's pool-acquisition
 * timeout (PGRST003). Each is safe to retry: the failed statement rolled back.
 */
const TRANSIENT_DB_CODES = new Set([
  "40P01",
  "40001",
  "57014",
  "55P03",
  "53300",
  "57P03",
  "08000",
  "08003",
  "08006",
  "PGRST003",
]);

const TRANSIENT_DB_MESSAGE =
  /timed out acquiring connection|statement timeout|deadlock detected|could not serialize|connection (?:refused|reset|closed)/i;

/** True when a PostgREST/Postgres error is a transient capacity failure. */
export function isTransientDbError(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  if (error.code !== undefined && error.code !== null && TRANSIENT_DB_CODES.has(error.code)) {
    return true;
  }

  return TRANSIENT_DB_MESSAGE.test(error.message ?? "");
}

/** True when a thrown fetch/socket error is worth one more attempt. */
function isTransientThrownError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message} ${String(error.cause ?? "")}`
      : String(error);

  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|network|connection/i.test(
    message,
  );
}

/** Short jittered backoff: lets the winning transaction commit, stays snappy. */
function retryDelayMs(attempt: number): number {
  const base = 25 * 2 ** attempt;

  return base + Math.floor(Math.random() * base);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Inserts the held appointment. The exclusion constraint is the concurrency guard. */
export async function insertHold(row: HoldRowInput): Promise<InsertHoldOutcome> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return { status: "error" };
  }

  for (let attempt = 0; attempt < DB_ATTEMPTS; attempt += 1) {
    try {
      const { data, error } = await admin
        .from("appointments")
        .insert({
          customer_id: row.customerId,
          staff_id: row.staffId,
          status: "held",
          source: "online",
          starts_at: row.startsAt,
          blocked_until: row.blockedUntil,
          duration_minutes: row.durationMinutes,
          price_paise: row.pricePaise,
          hold_expires_at: row.holdExpiresAt,
          manage_token_hash: row.manageTokenHash,
        })
        .select("id")
        .single();

      if (!error) {
        return { status: "ok", id: (data as { id: string }).id };
      }

      // 23P01: exclusion constraint (no_double_booking) - another request won.
      if (error.code === "23P01") {
        return { status: "conflict" };
      }
      // 23505: unique violation, practically only the manage_token hash.
      if (error.code === "23505") {
        return { status: "token_collision" };
      }
      if (isTransientDbError(error)) {
        if (attempt < DB_ATTEMPTS - 1) {
          await sleep(retryDelayMs(attempt));
          continue;
        }

        return { status: "transient" };
      }

      return { status: "error" };
    } catch (error) {
      const transient = isTransientThrownError(error);

      if (transient && attempt < DB_ATTEMPTS - 1) {
        await sleep(retryDelayMs(attempt));
        continue;
      }

      return { status: transient ? "transient" : "error" };
    }
  }

  return { status: "transient" };
}

export interface AppointmentServiceInput {
  appointmentId: string;
  serviceId: string;
  serviceName: string;
  pricePaise: number;
  durationMinutes: number;
}

/** Snapshot of the booked service, so later catalogue edits never change it. */
export async function insertAppointmentService(
  input: AppointmentServiceInput | AppointmentServiceInput[],
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  for (let attempt = 0; attempt < DB_ATTEMPTS; attempt += 1) {
    try {
      // PostgREST inserts all lines in a single statement. A retry cannot leave a partial selection.
      const rows = (Array.isArray(input) ? input : [input]).map((line) => ({
        appointment_id: line.appointmentId,
        service_id: line.serviceId,
        service_name: line.serviceName,
        price_paise: line.pricePaise,
        duration_minutes: line.durationMinutes,
        quantity: 1,
      }));
      const { error } = await admin.from("appointment_services").insert(rows);

      if (!error) {
        return ok(true);
      }

      // 23505: a retried attempt already wrote the snapshot; it exists.
      if (error.code === "23505") {
        return ok(true);
      }

      if (isTransientDbError(error) && attempt < DB_ATTEMPTS - 1) {
        await sleep(retryDelayMs(attempt));
        continue;
      }

      return FAILED;
    } catch (error) {
      if (isTransientThrownError(error) && attempt < DB_ATTEMPTS - 1) {
        await sleep(retryDelayMs(attempt));
        continue;
      }

      return FAILED;
    }
  }

  return FAILED;
}

/** Best-effort cleanup when a hold could only be half-written. */
export async function deleteAppointment(id: string): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("appointments").delete().eq("id", id);

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

export interface HoldAppointmentRecord {
  id: string;
  status: string;
  manageTokenHash: string;
  holdExpiresAt: string | null;
}

export async function findHoldAppointment(
  id: string,
): Promise<DataResult<HoldAppointmentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, status, manage_token_hash, hold_expires_at")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as AppointmentRow;

    return ok({
      id: row.id,
      status: row.status,
      manageTokenHash: row.manage_token_hash,
      holdExpiresAt: row.hold_expires_at,
    });
  } catch {
    return FAILED;
  }
}

/** held -> expired, only while the row is still held. */
export async function expireHoldRow(id: string): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({ status: "expired" })
      .eq("id", id)
      .eq("status", "held")
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/**
 * The placeholder customer for anonymous holds. T3 replaces it with the
 * booking customer; a single sentinel row avoids junk customer rows.
 * Handles the race where two requests create it at once.
 */
export async function ensureGuestCustomer(): Promise<DataResult<string>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  for (let attempt = 0; attempt < DB_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await sleep(retryDelayMs(attempt - 1));
    }

    try {
      const existing = await admin
        .from("customers")
        .select("id")
        .eq("mobile", GUEST_HOLD_MOBILE)
        .maybeSingle();

      if (existing.error) {
        if (isTransientDbError(existing.error)) continue;
        return FAILED;
      }

      if (existing.data) {
        return ok((existing.data as { id: string }).id);
      }

      const created = await admin
        .from("customers")
        .insert({
          full_name: GUEST_HOLD_NAME,
          mobile: GUEST_HOLD_MOBILE,
          notes: "System placeholder for anonymous online holds; replaced on confirmation.",
        })
        .select("id")
        .single();

      if (!created.error) {
        return ok((created.data as { id: string }).id);
      }

      // Another request created it between the select and the insert.
      if (created.error.code === "23505") {
        const again = await admin
          .from("customers")
          .select("id")
          .eq("mobile", GUEST_HOLD_MOBILE)
          .maybeSingle();

        if (!again.error && again.data) {
          return ok((again.data as { id: string }).id);
        }

        if (again.error && isTransientDbError(again.error)) continue;
      }

      if (isTransientDbError(created.error)) continue;

      return FAILED;
    } catch (error) {
      if (isTransientThrownError(error)) continue;
      return FAILED;
    }
  }

  return FAILED;
}

// ---------------------------------------------------------------------------
// Confirmation and manage links (Phase 3 T3)
// ---------------------------------------------------------------------------

export interface AppointmentRecord {
  id: string;
  status: string;
  manageTokenHash: string;
  holdExpiresAt: string | null;
  customerId: string;
  staffId: string;
  startsAt: string;
  blockedUntil: string;
  durationMinutes: number;
  pricePaise: number;
  cancelledAt: string | null;
  /** Coupon snapshot (Phase 7 T2); optional so older readers stay compatible. */
  couponId?: string | null;
  couponCode?: string | null;
  /** Server-computed discount in paise; `pricePaise` is already net of it. */
  discountPaise?: number;
}

type AppointmentDetailRow = {
  id: string;
  status: string;
  manage_token_hash: string;
  hold_expires_at: string | null;
  customer_id: string;
  staff_id: string;
  starts_at: string;
  blocked_until: string;
  duration_minutes: number;
  price_paise: number;
  cancelled_at: string | null;
  coupon_id: string | null;
  coupon_code: string | null;
  discount_paise: number;
};

/** One appointment by id, for the confirm and manage-token flows. */
export async function findAppointmentById(
  id: string,
): Promise<DataResult<AppointmentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select(
        "id, status, manage_token_hash, hold_expires_at, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise, cancelled_at, coupon_id, coupon_code, discount_paise",
      )
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as AppointmentDetailRow;

    return ok({
      id: row.id,
      status: row.status,
      manageTokenHash: row.manage_token_hash,
      holdExpiresAt: row.hold_expires_at,
      customerId: row.customer_id,
      staffId: row.staff_id,
      startsAt: row.starts_at,
      blockedUntil: row.blocked_until,
      durationMinutes: row.duration_minutes,
      pricePaise: row.price_paise,
      cancelledAt: row.cancelled_at,
      couponId: row.coupon_id,
      couponCode: row.coupon_code,
      discountPaise: row.discount_paise,
    });
  } catch {
    return FAILED;
  }
}

export interface AppointmentServiceRecord {
  serviceId: string;
  serviceName: string;
  pricePaise: number;
  durationMinutes: number;
  quantity: number;
}

type AppointmentServiceRow = {
  service_id: string;
  service_name: string;
  price_paise: number;
  duration_minutes: number;
  quantity: number;
};

/** The service snapshots of one appointment. */
export async function listAppointmentServices(
  appointmentId: string,
): Promise<DataResult<AppointmentServiceRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointment_services")
      .select("service_id, service_name, price_paise, duration_minutes, quantity")
      .eq("appointment_id", appointmentId)
      .order("created_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as AppointmentServiceRow[]).map((row) => ({
        serviceId: row.service_id,
        serviceName: row.service_name,
        pricePaise: row.price_paise,
        durationMinutes: row.duration_minutes,
        quantity: row.quantity,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface CustomerRecord {
  id: string;
  fullName: string;
}

/** A customer by canonical mobile number, or null. */
export async function findCustomerByMobile(
  mobile: string,
): Promise<DataResult<CustomerRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("customers")
      .select("id, full_name")
      .eq("mobile", mobile)
      .is("login_id", null)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as { id: string; full_name: string };

    return ok({ id: row.id, fullName: row.full_name });
  } catch {
    return FAILED;
  }
}

export interface PhoneBookingReplayRecord {
  appointmentId: string;
  staffId: string;
  startsAt: string;
  pricePaise: number;
  durationMinutes: number;
  customer: CustomerDetails;
}

/**
 * An already-confirmed booking of this customer at this exact start instant,
 * or null. A retried desk-booking submission (same customer, same slot) reads
 * this before creating a second hold, so the retry returns the original
 * booking instead of booking the chair twice and queueing A1 twice.
 *
 * The exact-match filter on the start instant means a retry that changed the
 * time is a new booking, which is what the desk intended.
 */
export async function findConfirmedBookingForCustomerAt(
  mobile: string,
  startsAt: string,
): Promise<DataResult<PhoneBookingReplayRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const customer = await admin
      .from("customers")
      .select("id, full_name, mobile")
      .eq("mobile", mobile)
      .is("login_id", null)
      .maybeSingle();

    if (customer.error) {
      return FAILED;
    }

    if (!customer.data) {
      return ok(null);
    }

    const customerRow = customer.data as { id: string; full_name: string; mobile: string };
    const appointment = await admin
      .from("appointments")
      .select("id, staff_id, starts_at, price_paise, duration_minutes")
      .eq("customer_id", customerRow.id)
      .eq("starts_at", startsAt)
      .in("status", ["confirmed", "checked_in", "in_service", "completed"])
      .order("starts_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (appointment.error) {
      return FAILED;
    }

    if (!appointment.data) {
      return ok(null);
    }

    const row = appointment.data as {
      id: string;
      staff_id: string;
      starts_at: string;
      price_paise: number;
      duration_minutes: number;
    };

    return ok({
      appointmentId: row.id,
      staffId: row.staff_id,
      startsAt: row.starts_at,
      pricePaise: row.price_paise,
      durationMinutes: row.duration_minutes,
      customer: {
        id: customerRow.id,
        fullName: customerRow.full_name,
        mobile: customerRow.mobile,
      },
    });
  } catch {
    return FAILED;
  }
}

export interface CustomerDetails {
  id: string;
  fullName: string;
  mobile: string;
}

/** A customer by id, for booking details. */
export async function findCustomerById(id: string): Promise<DataResult<CustomerDetails | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("customers")
      .select("id, full_name, mobile")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as { id: string; full_name: string; mobile: string };

    return ok({ id: row.id, fullName: row.full_name, mobile: row.mobile });
  } catch {
    return FAILED;
  }
}

/**
 * Creates the booking customer. A unique-mobile race is resolved by
 * reading the row the other request created.
 */
export async function createCustomer(input: {
  fullName: string;
  mobile: string;
}): Promise<DataResult<string>> {
  const result = await createGuestCustomer(input);
  return result.status === "ok" ? ok(result.data.id) : FAILED;
}

/** Only the request that inserted this customer can set initial preferences. */
export async function createGuestCustomer(input: {
  fullName: string;
  mobile: string;
}): Promise<DataResult<{ id: string; created: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const created = await admin
      .from("customers")
      .insert({ full_name: input.fullName, mobile: input.mobile })
      .select("id")
      .single();

    if (!created.error) {
      return ok({ id: (created.data as { id: string }).id, created: true });
    }

    if (created.error.code === "23505") {
      const again = await admin
        .from("customers")
        .select("id")
        .eq("mobile", input.mobile)
        .is("login_id", null)
        .maybeSingle();

      if (!again.error && again.data) {
        return ok({ id: (again.data as { id: string }).id, created: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/**
 * held -> confirmed, replacing the placeholder customer with the verified one
 * and clearing the hold expiry. The status filter and hold-expiry check make
 * this the single atomic claim: exactly one concurrent request can win.
 *
 * When `manageTokenHash` is given, the new manage token is written in the same
 * statement: a confirmed booking either has both the new status and the token,
 * or neither. That is what makes a waitlist claim recoverable.
 */
export async function confirmAppointment(
  id: string,
  customerId: string,
  nowIso: string,
  manageTokenHash?: string,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const update: Record<string, unknown> = {
      status: "confirmed",
      customer_id: customerId,
      hold_expires_at: null,
    };

    if (manageTokenHash !== undefined) {
      update.manage_token_hash = manageTokenHash;
    }

    const { data, error } = await admin
      .from("appointments")
      .update(update)
      .eq("id", id)
      .eq("status", "held")
      .gt("hold_expires_at", nowIso)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

export interface ConfirmWithConfirmationInput {
  appointmentId: string;
  customerId: string;
  nowIso: string;
  /** Absolute My bookings URL for the A1 payload (built by the caller). */
  manageUrl: string;
  /** A1 calendar line; empty when the raw manage token is not known. */
  calendarLine: string;
}

/**
 * held -> confirmed plus the A1 outbox row, in one database transaction
 * (`confirm_booking_with_confirmation`, migration 20261219090000). The
 * function re-checks the held/live-hold guard under a row lock and resolves
 * the A1 rule inside the transaction: when the outbox row cannot be queued
 * the whole call fails and the appointment is left untouched, so the caller
 * answers an error and the customer can retry. Returns false when another
 * request changed the row first (the caller's re-read decides what that
 * means), and FAILED on any database error, including the missing-rule
 * raise. The older plain `confirmAppointment` above stays for the waitlist
 * claim, whose A1 enqueue remains a separate best-effort step.
 */
export async function confirmAppointmentWithConfirmation(
  input: ConfirmWithConfirmationInput,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("confirm_booking_with_confirmation", {
      p_appointment_id: input.appointmentId,
      p_customer_id: input.customerId,
      p_now: input.nowIso,
      p_manage_url: input.manageUrl,
      p_calendar_line: input.calendarLine,
    });

    if (error) {
      return FAILED;
    }

    return ok(data === true);
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Payment support (Phase 4 T2)
// ---------------------------------------------------------------------------

/**
 * Points a held appointment at the booking customer without confirming it.
 * Used when a payment is due: the row stays `held` (still blocking the chair)
 * until the verified webhook confirms the payment.
 */
export async function attachCustomerToHold(
  id: string,
  customerId: string,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({ customer_id: customerId })
      .eq("id", id)
      .eq("status", "held")
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/**
 * Extends a live hold to at least `minExpiresAt` (the payment window) and
 * returns the expiry that is now in force. A hold that is already longer is
 * left alone. Returns null when the row is no longer held (confirmed or
 * expired by a concurrent request).
 */
export async function extendHoldForPayment(
  id: string,
  minExpiresAt: string,
): Promise<DataResult<string | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const extended = await admin
      .from("appointments")
      .update({ hold_expires_at: minExpiresAt })
      .eq("id", id)
      .eq("status", "held")
      .lt("hold_expires_at", minExpiresAt)
      .select("hold_expires_at");

    if (extended.error) {
      return FAILED;
    }

    if (((extended.data ?? []) as { hold_expires_at: string }[]).length === 1) {
      return ok(minExpiresAt);
    }

    const current = await admin
      .from("appointments")
      .select("status, hold_expires_at")
      .eq("id", id)
      .maybeSingle();

    if (current.error) {
      return FAILED;
    }

    if (!current.data) {
      return ok(null);
    }

    const row = current.data as { status: string; hold_expires_at: string | null };

    if (row.status !== "held") {
      return ok(null);
    }

    return ok(row.hold_expires_at ?? minExpiresAt);
  } catch {
    return FAILED;
  }
}

/**
 * held -> confirmed after the verified payment, without the hold-expiry filter:
 * a payment that arrives after the hold lapsed is still honoured when the slot
 * is free. The exclusion constraint is the re-check - if the chair was taken
 * meanwhile the update fails with 23P01 and the caller refunds.
 */
export async function confirmAppointmentAfterPayment(
  id: string,
  customerId: string,
): Promise<DataResult<"ok" | "conflict" | "not_found">> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({ status: "confirmed", customer_id: customerId, hold_expires_at: null })
      .eq("id", id)
      .eq("status", "held")
      .select("id");

    if (error) {
      return error.code === "23P01" ? ok("conflict") : FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1 ? "ok" : "not_found");
  } catch {
    return FAILED;
  }
}

/** Active appointments overlapping one range for a barber, excluding one row. */
export async function findOverlappingAppointments(
  staffId: string,
  startsAt: string,
  blockedUntil: string,
  excludeAppointmentId: string,
): Promise<DataResult<{ id: string }[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id")
      .eq("staff_id", staffId)
      .in("status", [...ACTIVE_APPOINTMENT_STATUSES])
      .lt("starts_at", blockedUntil)
      .gt("blocked_until", startsAt)
      .neq("id", excludeAppointmentId);

    if (error) {
      return FAILED;
    }

    return ok((data ?? []) as { id: string }[]);
  } catch {
    return FAILED;
  }
}

/** One consent row per customer and type; later answers replace earlier ones. */ export async function upsertConsent(input: {
  customerId: string;
  type: "booking_messages" | "marketing_messages";
  granted: boolean;
  source: string;
  nowIso: string;
  /**
   * Overrides the `granted_at` value. Used when revoking from the preferences
   * screen: the last grant time is kept and only `revoked_at` moves. Omitted by
   * the booking flow, which keeps its original "latest answer wins" behaviour.
   */
  grantedAtIso?: string | null;
}): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const grantedAt = input.granted
      ? (input.grantedAtIso ?? input.nowIso)
      : (input.grantedAtIso ?? null);

    const { error } = await admin.from("consents").upsert(
      {
        customer_id: input.customerId,
        type: input.type,
        granted: input.granted,
        source: input.source,
        granted_at: grantedAt,
        revoked_at: input.granted ? null : input.nowIso,
      },
      { onConflict: "customer_id,type" },
    );

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

/** Display name of the assigned barber, or null when the row is gone. */
export async function findStaffName(staffId: string): Promise<DataResult<string | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("staff")
      .select("display_name")
      .eq("id", staffId)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? (data as { display_name: string }).display_name : null);
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Reschedule, cancel and audit (Phase 3 T4)
// ---------------------------------------------------------------------------

/** What a reschedule update did: applied, lost a race, or the row changed state. */
export type RescheduleOutcome = "ok" | "conflict" | "not_found";

export interface DeskChange {
  actorId: string;
  expectedStart: string;
  staffId: string;
}

export interface RescheduleAppointmentInput {
  desk?: DeskChange;
  id: string;
  startsAt: string;
  blockedUntil: string;
  staffId: string;
  durationMinutes: number;
  pricePaise: number;
  nowIso: string;
  /** Absolute My bookings URL for the A4 payload (built by the caller). */
  manageUrl: string;
  /** Shop time zone for the A4 change-summary text. */
  timeZone: string;
}

/**
 * Moves a confirmed appointment, supersedes its pending A2/A3 reminders and
 * queues the A4 customer/barber notices - all in one database transaction
 * (`reschedule_booking_with_change_notices`, migration 20261219090000). The
 * `status = 'confirmed'` guard runs under a row lock and the exclusion
 * constraint still decides races: a conflicting move fails with 23P01 and
 * changes nothing, and a missing A4 rule rolls the move back too, so the
 * times, the pending reminders and the notices always agree.
 */
export async function rescheduleAppointmentWithChangeNotices(
  input: RescheduleAppointmentInput,
): Promise<DataResult<RescheduleOutcome>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc(
      input.desk ? "change_desk_booking" : "reschedule_booking_with_change_notices",
      {
        ...(input.desk && {
          p_actor: input.desk.actorId,
          p_expected_start: input.desk.expectedStart,
          p_operation: "reschedule",
        }),
        p_appointment_id: input.id,
        p_now: input.nowIso,
        p_starts_at: input.startsAt,
        p_blocked_until: input.blockedUntil,
        p_staff_id: input.staffId,
        p_duration_minutes: input.durationMinutes,
        p_price_paise: input.pricePaise,
        p_manage_url: input.manageUrl,
        p_time_zone: input.timeZone,
      },
    );

    if (error) {
      // 23P01: the exclusion constraint - another appointment owns that time.
      return error.code === "23P01" ? ok("conflict") : FAILED;
    }

    return ok(data === "ok" ? "ok" : "not_found");
  } catch {
    return FAILED;
  }
}

export interface CancelAppointmentInput {
  desk?: DeskChange;
  id: string;
  nowIso: string;
  cancelReason: string;
  /** Absolute My bookings URL for the A4 payload (built by the caller). */
  manageUrl: string;
  /** Shop time zone for the A4 change-summary text. */
  timeZone: string;
}

/**
 * confirmed -> cancelled, its pending A2/A3 reminders superseded and the A4
 * customer/barber notices queued - all in one database transaction
 * (`cancel_booking_with_change_notices`, migration 20261219090000). Returns
 * false when the row is gone or no longer confirmed (a double cancel can
 * never start a second transition or notice); a failed notice rolls the
 * cancel back with it.
 */
export async function cancelAppointmentWithChangeNotices(
  input: CancelAppointmentInput,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc(
      input.desk ? "change_desk_booking" : "cancel_booking_with_change_notices",
      {
        ...(input.desk && {
          p_actor: input.desk.actorId,
          p_expected_start: input.desk.expectedStart,
          p_staff_id: input.desk.staffId,
          p_operation: "cancel",
        }),
        p_appointment_id: input.id,
        p_now: input.nowIso,
        p_cancel_reason: input.cancelReason,
        p_manage_url: input.manageUrl,
        p_time_zone: input.timeZone,
      },
    );

    if (error) {
      return FAILED;
    }

    return ok(input.desk ? data === "ok" : data === true);
  } catch {
    return FAILED;
  }
}

export interface AuditLogInput {
  action: string;
  entityTable: string;
  entityId: string;
  actorRole: string;
  /**
   * The staff member behind a staff actor. The Audit page's staff filter and
   * the actor name join read actor_staff_id, so a staff write that omits it is
   * only attributable by role.
   */
  actorStaffId?: string | null;
  /** The Supabase Auth user, when the caller knows it (not every actor has one). */
  actorAuthUserId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/** Writes one audit row. audit_log is append-only and service-role writable. */
export async function insertAuditLog(input: AuditLogInput): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const row: Record<string, unknown> = {
      action: input.action,
      entity_table: input.entityTable,
      entity_id: input.entityId,
      actor_role: input.actorRole,
    };

    if (input.actorStaffId !== undefined && input.actorStaffId !== null) {
      row.actor_staff_id = input.actorStaffId;
    }

    if (input.actorAuthUserId !== undefined && input.actorAuthUserId !== null) {
      row.actor_auth_user_id = input.actorAuthUserId;
    }

    if (input.before !== undefined) {
      row.before = input.before;
    }

    if (input.after !== undefined) {
      row.after = input.after;
    }

    if (input.ip !== undefined && input.ip !== null) {
      row.ip = input.ip;
    }

    const { error } = await admin.from("audit_log").insert(row);

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

export interface AuditLogRecord {
  id: number;
  action: string;
  entityTable: string | null;
  entityId: string | null;
  actorRole: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

type AuditLogRow = {
  id: number;
  action: string;
  entity_table: string | null;
  entity_id: string | null;
  actor_role: string | null;
  before: unknown;
  after: unknown;
  created_at: string;
};

/**
 * The newest audit row for one action and entity, or null. Used by the
 * reconciliation job to replay the stored report of a day instead of
 * appending a duplicate row.
 */
export async function findLatestAuditLog(
  action: string,
  entityId: string,
): Promise<DataResult<AuditLogRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("audit_log")
      .select("id, action, entity_table, entity_id, actor_role, before, after, created_at")
      .eq("action", action)
      .eq("entity_id", entityId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as AuditLogRow;

    return ok({
      id: row.id,
      action: row.action,
      entityTable: row.entity_table,
      entityId: row.entity_id,
      actorRole: row.actor_role,
      before: row.before,
      after: row.after,
      createdAt: row.created_at,
    });
  } catch {
    return FAILED;
  }
}

export interface UpcomingAppointmentRecord {
  id: string;
  status: string;
  startsAt: string;
  holdExpiresAt: string | null;
}

type UpcomingRow = {
  id: string;
  status: string;
  starts_at: string;
  hold_expires_at: string | null;
};

/**
 * A customer's chair-occupying appointments from `sinceIso` on. The pure
 * counter (`countUpcomingBookings`) then drops expired holds; the SQL filter
 * only narrows the scan to rows that could still count.
 */
export async function listUpcomingAppointments(
  customerId: string,
  sinceIso: string,
  contactMobile?: string,
): Promise<DataResult<UpcomingAppointmentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    // The upcoming limit applies across contacts sharing a mobile. History stays scoped to one ID.
    const query = admin
      .from("appointments")
      .select("id, status, starts_at, hold_expires_at, customers!inner(mobile)");
    const { data, error } = await (
      contactMobile
        ? query.eq("customers.mobile", contactMobile)
        : query.eq("customer_id", customerId)
    )
      .in("status", [...UPCOMING_BOOKING_STATUSES])
      .gte("starts_at", sinceIso)
      .order("starts_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as UpcomingRow[]).map((row) => ({
        id: row.id,
        status: row.status,
        startsAt: row.starts_at,
        holdExpiresAt: row.hold_expires_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** Start instants of a customer's no-show appointments since `sinceIso`. */
export async function listNoShowStartsAt(
  customerId: string,
  sinceIso: string,
): Promise<DataResult<string[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("starts_at")
      .eq("customer_id", customerId)
      .eq("status", "no_show")
      .gte("starts_at", sinceIso)
      .order("starts_at", { ascending: false });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { starts_at: string }[]).map((row) => row.starts_at));
  } catch {
    return FAILED;
  }
}
