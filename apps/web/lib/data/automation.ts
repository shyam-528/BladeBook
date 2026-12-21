import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { scrubOutboxPayload } from "@/lib/automation/payload-scrub";

/**
 * Automation scheduling persistence (Phase 5 T3).
 *
 * Reads the appointments a time-based reminder is due for, the recipients and
 * contacts those messages need, and supersedes queued reminders after a booking
 * change. Service-role only: it scans across customers (lib/supabase/admin.ts).
 *
 * `now` is always passed in as an ISO instant; nothing here reads the clock, so
 * the due scan is testable with a fake clock (docs/SPEC.md §4).
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export interface ReminderCandidateRecord {
  id: string;
  customerId: string;
  staffId: string;
  status: string;
  startsAt: string;
  /** When the booking was made; a reminder is skipped for late bookings. */
  createdAt: string;
}

type ReminderCandidateRow = {
  id: string;
  customer_id: string;
  staff_id: string;
  status: string;
  starts_at: string;
  created_at: string;
};

/**
 * Confirmed (or checked-in) appointments starting inside `(fromIso, toIso]`,
 * oldest start first, at most `limit`. Cancelled, completed and no-show rows
 * are excluded by the status filter, so they can never receive a reminder.
 */
export async function listReminderCandidates(input: {
  statuses: readonly string[];
  fromIso: string;
  toIso: string;
  limit: number;
}): Promise<DataResult<ReminderCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, customer_id, staff_id, status, starts_at, created_at")
      .in("status", [...input.statuses])
      .gt("starts_at", input.fromIso)
      .lte("starts_at", input.toIso)
      .order("starts_at", { ascending: true })
      .limit(input.limit);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as ReminderCandidateRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        staffId: row.staff_id,
        status: row.status,
        startsAt: row.starts_at,
        createdAt: row.created_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** One confirmed/checked-in appointment with no A1 outbox row (healing sweep). */
export type MissingConfirmationCandidateRecord = ReminderCandidateRecord;

type MissingConfirmationRow = {
  id: string;
  customer_id: string;
  staff_id: string;
  status: string;
  starts_at: string;
  created_at: string;
};

/**
 * Confirmed (or checked-in) appointments that have no A1 (`a1_booking_confirmation`)
 * outbox row in any state, oldest start first, at most `limit`. Backed by the
 * `list_confirmed_appointments_missing_a1` SQL function (migration
 * 20261219090000): the anti-join lives in the database because PostgREST has
 * no portable NOT EXISTS, and filtering after a plain list would starve the
 * sweep on the first page forever. Cancelled, completed and no-show rows are
 * excluded by the status filter, and an appointment whose A1 row exists - even
 * cancelled or dead-lettered - is never offered again.
 */
export async function listConfirmedAppointmentsMissingConfirmation(input: {
  statuses: readonly string[];
  limit: number;
}): Promise<DataResult<MissingConfirmationCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_confirmed_appointments_missing_a1", {
      p_statuses: [...input.statuses],
      p_limit: input.limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as MissingConfirmationRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        staffId: row.staff_id,
        status: row.status,
        startsAt: row.starts_at,
        createdAt: row.created_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface CustomerRecipientRecord {
  id: string;
  fullName: string;
  mobile: string;
}

/** Customers by id, in one read (message recipients and names). */
export async function listCustomerRecipients(
  ids: readonly string[],
): Promise<DataResult<CustomerRecipientRecord[]>> {
  if (ids.length === 0) {
    return ok([]);
  }

  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("customers")
      .select("id, full_name, mobile")
      .in("id", [...ids]);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as { id: string; full_name: string; mobile: string }[]).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        mobile: row.mobile,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface StaffContactRecord {
  id: string;
  displayName: string;
  mobile: string | null;
  email: string | null;
}

/** Contact details for several staff members in one read (A22, desk alerts). */
export async function listStaffContacts(
  ids: readonly string[],
): Promise<DataResult<StaffContactRecord[]>> {
  if (ids.length === 0) {
    return ok([]);
  }

  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("staff")
      .select("id, display_name, mobile, email")
      .in("id", [...ids]);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as {
        id: string;
        display_name: string;
        mobile: string | null;
        email: string | null;
      }[]).map((row) => ({
        id: row.id,
        displayName: row.display_name,
        mobile: row.mobile,
        email: row.email,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** A barber's contact details for the A4 change notice to the barber/desk. */
export async function findStaffContact(
  staffId: string,
): Promise<DataResult<StaffContactRecord | null>> {
  const contacts = await listStaffContacts([staffId]);

  if (contacts.status === "error") {
    return FAILED;
  }

  return ok(contacts.data[0] ?? null);
}

export interface DeskContactRecord extends StaffContactRecord {
  /** `owner` or `receptionist`: who at the desk this is. */
  roleCode: string;
}

/**
 * The owner and receptionist accounts that operational alerts go to (A7
 * late-arrival alert, A10 absence summary). Active staff only, one row each;
 * a contact with neither mobile nor email is still returned so the caller can
 * report it as skipped instead of guessing an address.
 */
export async function listDeskContacts(): Promise<DataResult<DeskContactRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("staff")
      .select("id, display_name, mobile, email, roles!inner(code)")
      .eq("is_active", true)
      .in("roles.code", ["owner", "receptionist"])
      .order("sort_order", { ascending: true });

    if (error) {
      return FAILED;
    }

    type DeskRow = {
      id: string;
      display_name: string;
      mobile: string | null;
      email: string | null;
      roles: { code: string } | { code: string }[] | null;
    };

    return ok(
      ((data ?? []) as DeskRow[]).map((row) => {
        const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;

        return {
          id: row.id,
          displayName: row.display_name,
          mobile: row.mobile,
          email: row.email,
          roleCode: role?.code ?? "owner",
        };
      }),
    );
  } catch {
    return FAILED;
  }
}

export interface AppointmentInRangeRecord {
  id: string;
  customerId: string;
  staffId: string;
  status: string;
  startsAt: string;
}

/**
 * Appointments in the given statuses overlapping an instant range (for A10's
 * absence window and A22's shop day). Overlap, not containment: an
 * appointment that started before the range can still be affected by it.
 */
export async function listAppointmentsInRange(input: {
  fromIso: string;
  toIso: string;
  statuses: readonly string[];
  staffId?: string;
  limit: number;
}): Promise<DataResult<AppointmentInRangeRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    let query = admin
      .from("appointments")
      .select("id, customer_id, staff_id, status, starts_at")
      .in("status", [...input.statuses])
      .lt("starts_at", input.toIso)
      .gt("blocked_until", input.fromIso)
      .order("starts_at", { ascending: true })
      .limit(input.limit);

    if (input.staffId !== undefined) {
      query = query.eq("staff_id", input.staffId);
    }

    const { data, error } = await query;

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as {
        id: string;
        customer_id: string;
        staff_id: string;
        status: string;
        starts_at: string;
      }[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        staffId: row.staff_id,
        status: row.status,
        startsAt: row.starts_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface PendingMessageRecord {
  id: string;
  dedupeKey: string;
  scheduledAt: string;
}

/** Queued (not yet claimed) messages of one appointment. */
export async function listPendingMessages(
  appointmentId: string,
): Promise<DataResult<PendingMessageRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .select("id, dedupe_key, scheduled_at")
      .eq("appointment_id", appointmentId)
      .eq("status", "pending")
      .order("scheduled_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as { id: string; dedupe_key: string; scheduled_at: string }[]).map((row) => ({
        id: row.id,
        dedupeKey: row.dedupe_key,
        scheduledAt: row.scheduled_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

function asPayloadRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Moves queued rows to `cancelled` with a visible reason. Only `pending` rows
 * match: a row already claimed by a worker is left alone (its send is decided
 * by the worker's own just-before-send checks).
 *
 * `cancelled` is terminal, so payloads are scrubbed of raw-token material on
 * the way out (see scrubOutboxPayload in lib/automation/payload-scrub.ts). Rows whose payload needs
 * no scrubbing keep the single bulk update; token-bearing rows are updated
 * one by one with their scrubbed payload.
 */
export async function cancelPendingMessages(input: {
  ids: readonly string[];
  reason: string;
}): Promise<DataResult<number>> {
  if (input.ids.length === 0) {
    return ok(0);
  }

  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const pending = await admin
      .from("notification_outbox")
      .select("id, payload")
      .in("id", [...input.ids])
      .eq("status", "pending");

    if (pending.error) {
      return FAILED;
    }

    const rows = (pending.data ?? []) as { id: string; payload: unknown }[];
    const cleanIds: string[] = [];
    const tokenBearing: { id: string; payload: Record<string, unknown> }[] = [];

    for (const row of rows) {
      const payload = asPayloadRecord(row.payload);
      const scrubbed = scrubOutboxPayload(payload);

      if (JSON.stringify(scrubbed) === JSON.stringify(payload)) {
        cleanIds.push(row.id);
      } else {
        tokenBearing.push({ id: row.id, payload: scrubbed });
      }
    }

    let cancelled = 0;

    if (cleanIds.length > 0) {
      const { data, error } = await admin
        .from("notification_outbox")
        .update({ status: "cancelled", last_error: input.reason })
        .in("id", cleanIds)
        .eq("status", "pending")
        .select("id");

      if (error) {
        return FAILED;
      }

      cancelled += ((data ?? []) as { id: string }[]).length;
    }

    for (const row of tokenBearing) {
      const { data, error } = await admin
        .from("notification_outbox")
        .update({ status: "cancelled", last_error: input.reason, payload: row.payload })
        .eq("id", row.id)
        .eq("status", "pending")
        .select("id");

      if (error) {
        return FAILED;
      }

      cancelled += ((data ?? []) as { id: string }[]).length;
    }

    return ok(cancelled);
  } catch {
    return FAILED;
  }
}
