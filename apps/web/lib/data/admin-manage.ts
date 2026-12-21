import type { SupabaseClient } from "@supabase/supabase-js";

import type { ServiceInput, StaffInput } from "@/lib/admin/manage-schemas";
import type { DiscountType } from "@/lib/admin/manage";
import { isStaffRole, type StaffRole } from "@/lib/admin/roles";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the Manage admin area (Phase 6 T3, docs/SPEC.md §10).
 *
 * Every read and write goes through the signed-in staff member's Supabase
 * client, so row-level security is the second line of defence behind the role
 * checks in lib/server/admin-manage.ts: only an owner can read or change the
 * catalogue, staff, hours, time off, holidays and coupons
 * (supabase/migrations/20261209090700_rls_policies.sql). The service role is
 * never used here; audit rows are written separately by the service.
 *
 * Rows are mapped to camelCase. Money stays integer paise and timestamps stay
 * ISO strings in UTC; Postgres `time` values are normalised to `HH:MM`.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

/**
 * A write outcome: success, a unique-key clash (duplicate code/slug or the
 * same working-hours slot), an exclusion clash (overlapping time off), a row
 * that no longer exists, or any other database failure.
 */
export type WriteResult<T> =
  | { status: "ok"; data: T }
  | { status: "duplicate" }
  | { status: "overlap" }
  | { status: "not_found" }
  | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

type DbError = { code?: string } | null;

/** Postgres error codes decided by the database constraints, never guessed. */
function writeError(error: DbError): WriteResult<never> {
  switch (error?.code) {
    case "23505":
      return { status: "duplicate" };
    case "23P01":
      return { status: "overlap" };
    default:
      return { status: "error" };
  }
}

function hhmm(value: string | null): string {
  return (value ?? "").slice(0, 5);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface ManageServiceRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  pricePaise: number;
  durationMinutes: number;
  isPublished: boolean;
  isActive: boolean;
  sortOrder: number;
}

type ServiceDbRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  price_paise: number;
  duration_minutes: number;
  is_published: boolean;
  is_active: boolean;
  sort_order: number;
};

export async function listManageServices(): Promise<DataResult<ManageServiceRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("services")
      .select(
        "id, slug, name, description, category, price_paise, duration_minutes, is_published, is_active, sort_order",
      )
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as ServiceDbRow[]).map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        category: row.category,
        pricePaise: row.price_paise,
        durationMinutes: row.duration_minutes,
        isPublished: row.is_published,
        isActive: row.is_active,
        sortOrder: row.sort_order,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface ManageStaffRow {
  id: string;
  displayName: string;
  title: string | null;
  bio: string | null;
  role: StaffRole;
  isBookable: boolean;
  isActive: boolean;
  sortOrder: number;
  serviceIds: string[];
}

type StaffDbRow = {
  id: string;
  display_name: string;
  title: string | null;
  bio: string | null;
  is_bookable: boolean;
  is_active: boolean;
  sort_order: number;
  roles: { code: string } | { code: string }[] | null;
  staff_services: { service_id: string }[] | null;
};

function roleCode(value: StaffDbRow["roles"]): string | null {
  if (Array.isArray(value)) {
    return value[0]?.code ?? null;
  }

  return value?.code ?? null;
}

export async function listManageStaff(): Promise<DataResult<ManageStaffRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("staff")
      .select(
        "id, display_name, title, bio, is_bookable, is_active, sort_order, roles ( code ), staff_services ( service_id )",
      )
      .order("sort_order", { ascending: true })
      .order("display_name", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as StaffDbRow[]).map((row) => {
        const code = roleCode(row.roles);

        return {
          id: row.id,
          displayName: row.display_name,
          title: row.title,
          bio: row.bio,
          role: isStaffRole(code) ? code : "barber",
          isBookable: row.is_bookable,
          isActive: row.is_active,
          sortOrder: row.sort_order,
          serviceIds: (row.staff_services ?? []).map((skill) => skill.service_id),
        };
      }),
    );
  } catch {
    return FAILED;
  }
}

export interface ManageWorkingHoursRow {
  id: string;
  staffId: string | null;
  weekday: number;
  opensAt: string;
  closesAt: string;
  isActive: boolean;
}

type WorkingHoursDbRow = {
  id: string;
  staff_id: string | null;
  weekday: number;
  opens_at: string;
  closes_at: string;
  is_active: boolean;
};

export async function listManageWorkingHours(): Promise<DataResult<ManageWorkingHoursRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("working_hours")
      .select("id, staff_id, weekday, opens_at, closes_at, is_active")
      .order("weekday", { ascending: true })
      .order("opens_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as WorkingHoursDbRow[]).map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        weekday: row.weekday,
        opensAt: hhmm(row.opens_at),
        closesAt: hhmm(row.closes_at),
        isActive: row.is_active,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface ManageTimeOffRow {
  id: string;
  staffId: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}

type TimeOffDbRow = {
  id: string;
  staff_id: string;
  starts_at: string;
  ends_at: string;
  reason: string | null;
};

export async function listManageTimeOff(): Promise<DataResult<ManageTimeOffRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("time_off")
      .select("id, staff_id, starts_at, ends_at, reason")
      .order("starts_at", { ascending: false })
      .limit(100);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as TimeOffDbRow[]).map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        reason: row.reason,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface ManageHolidayRow {
  id: string;
  holidayDate: string;
  name: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

type HolidayDbRow = {
  id: string;
  holiday_date: string;
  name: string;
  is_closed: boolean;
  opens_at: string | null;
  closes_at: string | null;
};

export async function listManageHolidays(): Promise<DataResult<ManageHolidayRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("holidays")
      .select("id, holiday_date, name, is_closed, opens_at, closes_at")
      .order("holiday_date", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as HolidayDbRow[]).map((row) => ({
        id: row.id,
        holidayDate: row.holiday_date,
        name: row.name,
        isClosed: row.is_closed,
        opensAt: row.opens_at === null ? null : hhmm(row.opens_at),
        closesAt: row.closes_at === null ? null : hhmm(row.closes_at),
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface ManageCouponRow {
  id: string;
  code: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  isActive: boolean;
}

type CouponDbRow = {
  id: string;
  code: string;
  description: string | null;
  discount_type: string;
  discount_value: number;
  max_discount_paise: number | null;
  min_order_paise: number;
  valid_from: string | null;
  valid_until: string | null;
  max_redemptions: number | null;
  redemption_count: number;
  is_active: boolean;
};

export async function listManageCoupons(): Promise<DataResult<ManageCouponRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("coupons")
      .select(
        "id, code, description, discount_type, discount_value, max_discount_paise, min_order_paise, valid_from, valid_until, max_redemptions, redemption_count, is_active",
      )
      .order("is_active", { ascending: false })
      .order("code", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as CouponDbRow[]).map((row) => ({
        id: row.id,
        code: row.code,
        description: row.description,
        discountType: row.discount_type === "percent" ? "percent" : "fixed",
        discountValue: row.discount_value,
        maxDiscountPaise: row.max_discount_paise,
        minOrderPaise: row.min_order_paise,
        validFrom: row.valid_from,
        validUntil: row.valid_until,
        maxRedemptions: row.max_redemptions,
        redemptionCount: row.redemption_count,
        isActive: row.is_active,
      })),
    );
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function serviceColumns(input: ServiceInput): Record<string, unknown> {
  return {
    name: input.name,
    slug: input.slug,
    description: input.description,
    category: input.category,
    price_paise: input.pricePaise,
    duration_minutes: input.durationMinutes,
    is_published: input.isPublished,
    is_active: input.isActive,
  };
}

export async function insertService(
  input: ServiceInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("services")
      .insert(serviceColumns(input))
      .select("id")
      .single();

    if (error) {
      return writeError(error);
    }

    return { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function updateServiceRow(
  id: string,
  input: ServiceInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("services")
      .update(serviceColumns(input))
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return writeError(error);
    }

    return data === null
      ? { status: "not_found" }
      : { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function updateServiceActive(
  id: string,
  isActive: boolean,
): Promise<WriteResult<true>> {
  return updateFlag("services", id, { is_active: isActive });
}

async function updateFlag(
  table: "services" | "working_hours" | "coupons",
  id: string,
  columns: Record<string, boolean>,
): Promise<WriteResult<true>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from(table)
      .update(columns)
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return writeError(error);
    }

    return data === null ? { status: "not_found" } : { status: "ok", data: true };
  } catch {
    return { status: "error" };
  }
}

export async function updateStaffRow(
  id: string,
  input: StaffInput,
): Promise<WriteResult<true>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("staff")
      .update({
        display_name: input.displayName,
        title: input.title,
        bio: input.bio,
        is_bookable: input.isBookable,
        is_active: input.isActive,
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return writeError(error);
    }

    return data === null ? { status: "not_found" } : { status: "ok", data: true };
  } catch {
    return { status: "error" };
  }
}

/**
 * Replaces a barber's skills without ever losing the existing set: new rows
 * are upserted first, then the ones no longer chosen are deleted.
 */
export async function syncStaffServices(
  staffId: string,
  serviceIds: readonly string[],
): Promise<WriteResult<true>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    if (serviceIds.length > 0) {
      const { error: insertError } = await client.from("staff_services").upsert(
        serviceIds.map((serviceId) => ({ staff_id: staffId, service_id: serviceId })),
        { onConflict: "staff_id,service_id", ignoreDuplicates: true },
      );

      if (insertError) {
        return writeError(insertError);
      }

      const { error: deleteError } = await client
        .from("staff_services")
        .delete()
        .eq("staff_id", staffId)
        .not("service_id", "in", `(${serviceIds.join(",")})`);

      if (deleteError) {
        return writeError(deleteError);
      }

      return { status: "ok", data: true };
    }

    const { error } = await client.from("staff_services").delete().eq("staff_id", staffId);

    return error ? writeError(error) : { status: "ok", data: true };
  } catch {
    return { status: "error" };
  }
}

export interface WorkingHoursWriteInput {
  staffId: string | null;
  weekday: number;
  opensAt: string;
  closesAt: string;
}

export async function insertWorkingHours(
  input: WorkingHoursWriteInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("working_hours")
      .insert({
        staff_id: input.staffId,
        weekday: input.weekday,
        opens_at: input.opensAt,
        closes_at: input.closesAt,
      })
      .select("id")
      .single();

    if (error) {
      return writeError(error);
    }

    return { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function updateWorkingHoursActive(
  id: string,
  isActive: boolean,
): Promise<WriteResult<true>> {
  return updateFlag("working_hours", id, { is_active: isActive });
}

export async function deleteWorkingHoursRow(id: string): Promise<WriteResult<true>> {
  return deleteRow("working_hours", id);
}

async function deleteRow(
  table: "working_hours" | "time_off" | "holidays",
  id: string,
): Promise<WriteResult<true>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from(table)
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return writeError(error);
    }

    return data === null ? { status: "not_found" } : { status: "ok", data: true };
  } catch {
    return { status: "error" };
  }
}

export interface TimeOffWriteInput {
  staffId: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  createdBy: string;
}

export async function insertTimeOff(
  input: TimeOffWriteInput,
): Promise<WriteResult<ManageTimeOffRow>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("time_off")
      .insert({
        staff_id: input.staffId,
        starts_at: input.startsAt,
        ends_at: input.endsAt,
        reason: input.reason,
        created_by: input.createdBy,
      })
      .select("id, staff_id, starts_at, ends_at, reason")
      .single();

    if (error) {
      return writeError(error);
    }

    const row = data as TimeOffDbRow;

    return {
      status: "ok",
      data: {
        id: row.id,
        staffId: row.staff_id,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        reason: row.reason,
      },
    };
  } catch {
    return { status: "error" };
  }
}

export async function deleteTimeOffRow(id: string): Promise<WriteResult<true>> {
  return deleteRow("time_off", id);
}

export interface HolidayWriteInput {
  holidayDate: string;
  name: string;
  isClosed: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export async function insertHoliday(
  input: HolidayWriteInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("holidays")
      .insert({
        holiday_date: input.holidayDate,
        name: input.name,
        is_closed: input.isClosed,
        opens_at: input.isClosed ? null : input.opensAt,
        closes_at: input.isClosed ? null : input.closesAt,
      })
      .select("id")
      .single();

    if (error) {
      return writeError(error);
    }

    return { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function deleteHolidayRow(id: string): Promise<WriteResult<true>> {
  return deleteRow("holidays", id);
}

export interface CouponWriteInput {
  code: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  isActive: boolean;
}

function couponColumns(input: CouponWriteInput): Record<string, unknown> {
  return {
    code: input.code,
    description: input.description,
    discount_type: input.discountType,
    discount_value: input.discountValue,
    max_discount_paise: input.maxDiscountPaise,
    min_order_paise: input.minOrderPaise,
    valid_from: input.validFrom,
    valid_until: input.validUntil,
    max_redemptions: input.maxRedemptions,
    is_active: input.isActive,
  };
}

export async function insertCoupon(
  input: CouponWriteInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("coupons")
      .insert(couponColumns(input))
      .select("id")
      .single();

    if (error) {
      return writeError(error);
    }

    return { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function updateCouponRow(
  id: string,
  input: CouponWriteInput,
): Promise<WriteResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("coupons")
      .update(couponColumns(input))
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      return writeError(error);
    }

    return data === null
      ? { status: "not_found" }
      : { status: "ok", data: { id: (data as { id: string }).id } };
  } catch {
    return { status: "error" };
  }
}

export async function updateCouponActive(
  id: string,
  isActive: boolean,
): Promise<WriteResult<true>> {
  return updateFlag("coupons", id, { is_active: isActive });
}
