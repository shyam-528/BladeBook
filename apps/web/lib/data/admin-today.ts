import type { SupabaseClient } from "@supabase/supabase-js";

import type { WalkinStatus } from "@/lib/domain/queue";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the admin Today screen (Phase 6 T2).
 *
 * Reads and progress writes go through the signed-in staff member's Supabase
 * client, so row-level security is the second line of defence behind the role
 * checks in lib/server/admin-today.ts: a barber can only see and update their
 * own appointments, and only the front desk can change the walk-in queue
 * (supabase/migrations/20261209090700_rls_policies.sql). The service-role key
 * is never needed here.
 *
 * Rows are mapped to camelCase; money stays integer paise and timestamps stay
 * ISO strings in UTC. Mobile numbers are masked by the server service, not
 * returned raw to the page.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The statuses the day board shows: everything that happened or will happen. */
export const DAY_BOARD_STATUSES = [
  "confirmed",
  "checked_in",
  "in_service",
  "completed",
  "no_show",
  "cancelled",
] as const;

export interface DayAppointmentRow {
  id: string;
  status: string;
  source: string;
  startsAt: string;
  blockedUntil: string;
  durationMinutes: number;
  pricePaise: number;
  staffId: string;
  customerId: string;
  notes: string | null;
  checkedInAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface DayCustomerRow {
  id: string;
  fullName: string;
  mobile: string;
}

export interface DayServiceLine {
  appointmentId: string;
  serviceName: string;
  quantity: number;
}

export interface DayStaffRow {
  id: string;
  displayName: string;
  isBookable: boolean;
}

export interface DayQueueRow {
  id: string;
  guestName: string | null;
  guestMobile: string | null;
  serviceName: string | null;
  staffId: string | null;
  status: WalkinStatus;
  joinedAt: string;
  startedAt: string | null;
  estimatedWaitMinutes: number | null;
}

export interface DayPaymentRow {
  appointmentId: string;
  status: "paid" | "unpaid" | "failed" | "refunded" | "pending" | "review";
  balancePaise: number;
}

export interface TodayRows {
  appointments: DayAppointmentRow[];
  customers: DayCustomerRow[];
  serviceLines: DayServiceLine[];
  staff: DayStaffRow[];
  queue: DayQueueRow[];
  payments: DayPaymentRow[];
}

type AppointmentDbRow = {
  id: string;
  status: string;
  source: string;
  starts_at: string;
  blocked_until: string;
  duration_minutes: number;
  price_paise: number;
  staff_id: string;
  customer_id: string;
  notes: string | null;
  checked_in_at: string | null;
  started_at: string | null;
  completed_at: string | null;
};

type CustomerDbRow = { id: string; full_name: string; mobile: string };
type ServiceLineDbRow = { appointment_id: string; service_name: string; quantity: number };
type StaffDbRow = { id: string; display_name: string; is_bookable: boolean };
type ServiceJoin = { name: string } | { name: string }[] | null;
type QueueDbRow = {
  id: string;
  guest_name: string | null;
  guest_mobile: string | null;
  staff_id: string | null;
  status: WalkinStatus;
  joined_at: string;
  started_at: string | null;
  estimated_wait_minutes: number | null;
  services: ServiceJoin;
};
type PaymentDbRow = {
  appointment_id: string;
  status: DayPaymentRow["status"];
  balance_paise: number;
};

function joinName(joined: ServiceJoin): string | null {
  if (Array.isArray(joined)) {
    return joined[0]?.name ?? null;
  }

  return joined?.name ?? null;
}

/**
 * One shop-local day of appointments plus the rows the board needs to render
 * them (customer, service lines, barbers, walk-in queue, payments). One client
 * is created for the whole read so the RLS session is resolved once.
 */
export async function loadTodayRows(
  fromIso: string,
  toIso: string,
): Promise<DataResult<TodayRows>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const [appointments, staff, queue] = await Promise.all([
      client
        .from("appointments")
        .select(
          "id, status, source, starts_at, blocked_until, duration_minutes, price_paise, staff_id, customer_id, notes, checked_in_at, started_at, completed_at",
        )
        .gte("starts_at", fromIso)
        .lt("starts_at", toIso)
        .in("status", [...DAY_BOARD_STATUSES])
        .order("starts_at", { ascending: true })
        .order("id", { ascending: true }),
      client
        .from("staff")
        .select("id, display_name, is_bookable")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("display_name", { ascending: true }),
      client
        .from("walkin_queue")
        .select(
          "id, guest_name, guest_mobile, staff_id, status, joined_at, started_at, estimated_wait_minutes, services(name)",
        )
        .in("status", ["waiting", "called", "in_service"])
        .order("joined_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    if (appointments.error || staff.error || queue.error) {
      return FAILED;
    }

    const appointmentRows = (appointments.data ?? []) as AppointmentDbRow[];
    const appointmentIds = appointmentRows.map((row) => row.id);
    const customerIds = [...new Set(appointmentRows.map((row) => row.customer_id))];

    const [customers, serviceLines, payments] = await Promise.all([
      customerIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : client.from("customers").select("id, full_name, mobile").in("id", customerIds),
      appointmentIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : client
            .from("appointment_services")
            .select("appointment_id, service_name, quantity")
            .in("appointment_id", appointmentIds)
            .order("created_at", { ascending: true }),
      appointmentIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : client.rpc("desk_balances", { p_ids: appointmentIds }),
    ]);

    if (customers.error || serviceLines.error || payments.error) {
      return FAILED;
    }

    return ok({
      appointments: appointmentRows.map((row) => ({
        id: row.id,
        status: row.status,
        source: row.source,
        startsAt: row.starts_at,
        blockedUntil: row.blocked_until,
        durationMinutes: row.duration_minutes,
        pricePaise: row.price_paise,
        staffId: row.staff_id,
        customerId: row.customer_id,
        notes: row.notes,
        checkedInAt: row.checked_in_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
      })),
      customers: ((customers.data ?? []) as CustomerDbRow[]).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        mobile: row.mobile,
      })),
      serviceLines: ((serviceLines.data ?? []) as ServiceLineDbRow[]).map((row) => ({
        appointmentId: row.appointment_id,
        serviceName: row.service_name,
        quantity: row.quantity,
      })),
      staff: ((staff.data ?? []) as StaffDbRow[]).map((row) => ({
        id: row.id,
        displayName: row.display_name,
        isBookable: row.is_bookable,
      })),
      queue: ((queue.data ?? []) as QueueDbRow[]).map((row) => ({
        id: row.id,
        guestName: row.guest_name,
        guestMobile: row.guest_mobile,
        serviceName: joinName(row.services),
        staffId: row.staff_id,
        status: row.status,
        joinedAt: row.joined_at,
        startedAt: row.started_at,
        estimatedWaitMinutes: row.estimated_wait_minutes,
      })),
      payments: ((payments.data ?? []) as PaymentDbRow[]).map((row) => ({
        appointmentId: row.appointment_id,
        status: row.status,
        balancePaise: row.balance_paise,
      })),
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * What a guarded status update did:
 * - `ok`: this call made the change.
 * - `already`: the row is already in the target status (idempotent retry).
 * - `invalid`: the row exists but is in another status (someone acted first).
 * - `not_found`: no row is visible (deleted, or not this barber's).
 * - `error`: the database could not be reached.
 */
export type StatusUpdateOutcome = "ok" | "already" | "invalid" | "not_found" | "error";

async function currentStatus(
  client: SupabaseClient,
  table: "appointments" | "walkin_queue",
  id: string,
): Promise<{ status: string } | null | "error"> {
  try {
    const { data, error } = await client.from(table).select("status").eq("id", id).maybeSingle();

    if (error) {
      return "error";
    }

    return data === null ? null : { status: String(data.status) };
  } catch {
    return "error";
  }
}

/**
 * A progress update that only applies while the row is in one of `from`.
 * The status-flow trigger validates the transition itself; the `from` filter
 * makes a concurrent double action a no-op instead of an error. A retry of the
 * same action reports `already`, never a second transition.
 */
export async function updateAppointmentProgress(input: {
  id: string;
  from: readonly string[];
  to: string;
  nowIso: string;
  timestampColumn: "checked_in_at" | "started_at" | "completed_at" | null;
}): Promise<StatusUpdateOutcome> {
  const client = await staffClient();

  if (!client) {
    return "error";
  }

  try {
    const update: Record<string, unknown> = { status: input.to };

    if (input.timestampColumn !== null) {
      update[input.timestampColumn] = input.nowIso;
    }

    const { data, error } = await client
      .from("appointments")
      .update(update)
      .eq("id", input.id)
      .in("status", [...input.from])
      .select("id");

    if (error) {
      return "error";
    }

    if (((data ?? []) as { id: string }[]).length === 1) {
      return "ok";
    }

    const current = await currentStatus(client, "appointments", input.id);

    if (current === "error") {
      return "error";
    }

    if (current === null) {
      return "not_found";
    }

    return current.status === input.to ? "already" : "invalid";
  } catch {
    return "error";
  }
}

/** Records that a desk-created booking came in by phone (audit + source column). */
export async function markAppointmentSource(
  id: string,
  source: "phone" | "admin",
): Promise<boolean> {
  const client = await staffClient();

  if (!client) {
    return false;
  }

  try {
    const { data, error } = await client
      .from("appointments")
      .update({ source })
      .eq("id", id)
      .eq("status", "held")
      .select("id");

    return error === null && ((data ?? []) as { id: string }[]).length === 1;
  } catch {
    return false;
  }
}

export interface AdminQueueEntryRow {
  id: string;
  guestName: string | null;
  serviceName: string | null;
  staffId: string | null;
  status: WalkinStatus;
}

/** One queue row, read through RLS (a barber only sees their own). */
export async function findQueueEntryForAdmin(
  id: string,
): Promise<DataResult<AdminQueueEntryRow | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("walkin_queue")
      .select("id, guest_name, staff_id, status, services(name)")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as {
      id: string;
      guest_name: string | null;
      staff_id: string | null;
      status: WalkinStatus;
      services: ServiceJoin;
    };

    return ok({
      id: row.id,
      guestName: row.guest_name,
      serviceName: joinName(row.services),
      staffId: row.staff_id,
      status: row.status,
    });
  } catch {
    return FAILED;
  }
}

/**
 * A guarded walk-in status change. `called_at`, `started_at` and `finished_at`
 * are stamps of the move, never client values. Assigning a barber is only done
 * by the server after it checked the staff row.
 */
export async function updateQueueEntryStatus(input: {
  id: string;
  from: readonly WalkinStatus[];
  to: WalkinStatus;
  nowIso: string;
  staffId?: string | null;
}): Promise<StatusUpdateOutcome> {
  const client = await staffClient();

  if (!client) {
    return "error";
  }

  try {
    const update: Record<string, unknown> = { status: input.to };

    if (input.to === "called") {
      update.called_at = input.nowIso;
    }

    if (input.to === "in_service") {
      update.started_at = input.nowIso;
    }

    if (input.to === "completed") {
      update.finished_at = input.nowIso;
    }

    if (input.staffId !== undefined && input.staffId !== null) {
      update.staff_id = input.staffId;
    }

    const { data, error } = await client
      .from("walkin_queue")
      .update(update)
      .eq("id", input.id)
      .in("status", [...input.from])
      .select("id");

    if (error) {
      return "error";
    }

    if (((data ?? []) as { id: string }[]).length === 1) {
      return "ok";
    }

    const current = await currentStatus(client, "walkin_queue", input.id);

    if (current === "error") {
      return "error";
    }

    if (current === null) {
      return "not_found";
    }

    return current.status === input.to ? "already" : "invalid";
  } catch {
    return "error";
  }
}

export type ReceiptOutcome =
  "recorded" | "already" | "review" | "invalid" | "forbidden" | "unavailable";

export async function recordDeskReceipt(
  appointmentId: string,
  method: "cash" | "upi",
  expectedPaise: number,
): Promise<ReceiptOutcome> {
  try {
    const client = await staffClient();
    if (!client) return "unavailable";
    // The signed-in RPC checks assignment, computes the actual balance and writes
    // the receipt and audit event inside one transaction.
    const { data, error } = await client.rpc("record_desk_receipt", {
      p_appointment_id: appointmentId,
      p_method: method,
      p_expected_paise: expectedPaise,
    });
    if (
      !error &&
      (data === "recorded" ||
        data === "already" ||
        data === "invalid" ||
        data === "forbidden" ||
        data === "review")
    )
      return data;
  } catch {
    // A lost response may follow a commit. The unique appointment key protects retries.
  }
  return "unavailable";
}
