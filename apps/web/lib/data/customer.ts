import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Customer account reads and writes for My bookings (Phase 3 T6).
 *
 * Everything here is service-role only: a customer's own appointments,
 * consents and name are private, and the API proves ownership with a signed
 * session token instead of Supabase Auth. Row-level security still protects
 * every browser-facing path; this module runs on the server only
 * (lib/supabase/admin.ts).
 *
 * `now` is never read here. Callers pass ISO instants in, so the server
 * services own the clock (docs/SPEC.md §4).
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export type ConsentType = "booking_messages" | "marketing_messages";

export interface ConsentRecord {
  type: ConsentType;
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
}

type ConsentRow = {
  type: ConsentType;
  granted: boolean;
  granted_at: string | null;
  revoked_at: string | null;
  updated_at: string;
};

/** The one row per consent type, newest state included. */
export async function listConsents(customerId: string): Promise<DataResult<ConsentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("consents")
      .select("type, granted, granted_at, revoked_at, updated_at")
      .eq("customer_id", customerId)
      .order("type", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as ConsentRow[]).map((row) => ({
        type: row.type,
        granted: row.granted,
        grantedAt: row.granted_at,
        revokedAt: row.revoked_at,
        updatedAt: row.updated_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface CustomerAppointmentRecord {
  id: string;
  status: string;
  startsAt: string;
  blockedUntil: string;
  durationMinutes: number;
  pricePaise: number;
  staffId: string;
  cancelledAt: string | null;
  createdAt: string;
}

type CustomerAppointmentRow = {
  id: string;
  status: string;
  starts_at: string;
  blocked_until: string;
  duration_minutes: number;
  price_paise: number;
  staff_id: string;
  cancelled_at: string | null;
  created_at: string;
};

/**
 * One customer's appointments, newest start first.
 *
 * Held rows are included: the query is scoped to the customer, and a real
 * customer only owns a held row if an admin wrote one by hand. The server
 * decides which statuses count as upcoming.
 */
export async function listCustomerAppointments(
  customerId: string,
  limit: number,
): Promise<DataResult<CustomerAppointmentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select(
        "id, status, starts_at, blocked_until, duration_minutes, price_paise, staff_id, cancelled_at, created_at",
      )
      .eq("customer_id", customerId)
      .order("starts_at", { ascending: false })
      .limit(limit);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as CustomerAppointmentRow[]).map((row) => ({
        id: row.id,
        status: row.status,
        startsAt: row.starts_at,
        blockedUntil: row.blocked_until,
        durationMinutes: row.duration_minutes,
        pricePaise: row.price_paise,
        staffId: row.staff_id,
        cancelledAt: row.cancelled_at,
        createdAt: row.created_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface AppointmentServiceLineRecord {
  serviceId: string;
  appointmentId: string;
  serviceName: string;
  pricePaise: number;
  durationMinutes: number;
  quantity: number;
}

type AppointmentServiceLineRow = {
  appointment_id: string;
  service_id: string;
  service_name: string;
  price_paise: number;
  duration_minutes: number;
  quantity: number;
};

/** The service snapshots of several appointments in one read. */
export async function listAppointmentServiceLines(
  appointmentIds: readonly string[],
): Promise<DataResult<AppointmentServiceLineRecord[]>> {
  if (appointmentIds.length === 0) {
    return ok([]);
  }

  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointment_services")
      .select("appointment_id, service_id, service_name, price_paise, duration_minutes, quantity")
      .in("appointment_id", [...appointmentIds])
      .order("created_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as AppointmentServiceLineRow[]).map((row) => ({
        appointmentId: row.appointment_id,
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

/** staff id -> display name for the appointments in one response. */
export async function listStaffDisplayNames(
  staffIds: readonly string[],
): Promise<DataResult<Record<string, string>>> {
  if (staffIds.length === 0) {
    return ok({});
  }

  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("staff")
      .select("id, display_name")
      .in("id", [...staffIds]);

    if (error) {
      return FAILED;
    }

    const names: Record<string, string> = {};

    for (const row of (data ?? []) as { id: string; display_name: string }[]) {
      names[row.id] = row.display_name;
    }

    return ok(names);
  } catch {
    return FAILED;
  }
}

/** Changes the customer's display name. The mobile number is not editable here. */
export async function updateCustomerFullName(
  customerId: string,
  fullName: string,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("customers")
      .update({ full_name: fullName })
      .eq("id", customerId)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}
