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
}

/** The statuses that occupy a chair (SPEC §5 exclusion constraint predicate). */
export const ACTIVE_APPOINTMENT_STATUSES = [
  "held",
  "confirmed",
  "checked_in",
  "in_service",
] as const;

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
  | { status: "error" };

/** Inserts the held appointment. The exclusion constraint is the concurrency guard. */
export async function insertHold(row: HoldRowInput): Promise<InsertHoldOutcome> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return { status: "error" };
  }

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

    if (error) {
      // 23P01: exclusion constraint (no_double_booking) - another request won.
      if (error.code === "23P01") {
        return { status: "conflict" };
      }
      // 23505: unique violation, practically only the manage_token hash.
      if (error.code === "23505") {
        return { status: "token_collision" };
      }

      return { status: "error" };
    }

    return { status: "ok", id: (data as { id: string }).id };
  } catch {
    return { status: "error" };
  }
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
  input: AppointmentServiceInput,
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("appointment_services").insert({
      appointment_id: input.appointmentId,
      service_id: input.serviceId,
      service_name: input.serviceName,
      price_paise: input.pricePaise,
      duration_minutes: input.durationMinutes,
      quantity: 1,
    });

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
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
 * OTP-verified customer; a single sentinel row avoids junk customer rows.
 * Handles the race where two requests create it at once.
 */
export async function ensureGuestCustomer(): Promise<DataResult<string>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const existing = await admin
      .from("customers")
      .select("id")
      .eq("mobile", GUEST_HOLD_MOBILE)
      .maybeSingle();

    if (existing.error) {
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
    }

    return FAILED;
  } catch {
    return FAILED;
  }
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
        "id, status, manage_token_hash, hold_expires_at, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise, cancelled_at",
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
 * Creates the OTP-verified customer. A unique-mobile race is resolved by
 * reading the row the other request created.
 */
export async function createCustomer(input: {
  fullName: string;
  mobile: string;
}): Promise<DataResult<string>> {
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
      return ok((created.data as { id: string }).id);
    }

    if (created.error.code === "23505") {
      const again = await admin
        .from("customers")
        .select("id")
        .eq("mobile", input.mobile)
        .maybeSingle();

      if (!again.error && again.data) {
        return ok((again.data as { id: string }).id);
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
 */
export async function confirmAppointment(
  id: string,
  customerId: string,
  nowIso: string,
): Promise<DataResult<boolean>> {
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

/** One consent row per customer and type; later answers replace earlier ones. */
export async function upsertConsent(input: {
  customerId: string;
  type: "booking_messages" | "marketing_messages";
  granted: boolean;
  source: string;
  nowIso: string;
}): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("consents").upsert(
      {
        customer_id: input.customerId,
        type: input.type,
        granted: input.granted,
        source: input.source,
        granted_at: input.granted ? input.nowIso : null,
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

export interface RescheduleAppointmentInput {
  id: string;
  startsAt: string;
  blockedUntil: string;
  staffId: string;
  durationMinutes: number;
  pricePaise: number;
}

/**
 * Moves a confirmed appointment. The `status = 'confirmed'` filter and the
 * exclusion constraint are the concurrency guard: a conflicting move fails
 * with 23P01 and changes nothing.
 */
export async function rescheduleAppointment(
  input: RescheduleAppointmentInput,
): Promise<DataResult<RescheduleOutcome>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({
        starts_at: input.startsAt,
        blocked_until: input.blockedUntil,
        staff_id: input.staffId,
        duration_minutes: input.durationMinutes,
        price_paise: input.pricePaise,
      })
      .eq("id", input.id)
      .eq("status", "confirmed")
      .select("id");

    if (error) {
      // 23P01: the exclusion constraint - another appointment owns that time.
      return error.code === "23P01" ? ok("conflict") : FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1 ? "ok" : "not_found");
  } catch {
    return FAILED;
  }
}

export interface CancelAppointmentInput {
  id: string;
  nowIso: string;
  cancelReason: string;
}

/**
 * confirmed -> cancelled, the transition the schema allows. The status filter
 * makes a double cancel harmless: the second update matches no row.
 */
export async function cancelAppointment(
  input: CancelAppointmentInput,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({
        status: "cancelled",
        cancelled_at: input.nowIso,
        cancel_reason: input.cancelReason,
      })
      .eq("id", input.id)
      .eq("status", "confirmed")
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

export interface AuditLogInput {
  action: string;
  entityTable: string;
  entityId: string;
  actorRole: string;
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
