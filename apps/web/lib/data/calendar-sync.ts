import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * A23 calendar-sync persistence (Phase 7 T4).
 *
 * The database is authoritative: this module reads the appointment state and
 * the stored external event ids, and writes the ids the integration returns.
 * Nothing here talks to Google.
 *
 * `now` is an input so the candidate window is testable with a fake clock.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export type CalendarSyncCandidateKind = "upsert" | "delete";

export interface CalendarSyncCandidateRecord {
  appointmentId: string;
  kind: CalendarSyncCandidateKind;
}

type CalendarSyncCandidateRow = { appointment_id: string; kind: string };

/**
 * Appointments the calendar may be out of date for, from the
 * `list_calendar_sync_candidates` SQL function:
 *
 * - `upsert`: upcoming active appointment with no event for its current
 *   barber, a stale start (rescheduled) or an event left on another barber;
 * - `delete`: terminal or finished appointment that still has an event.
 *
 * The anti-join lives in SQL so already-synced rows drop out and a repeated
 * scan makes progress instead of rescanning the same page.
 */
export async function listCalendarSyncCandidates(input: {
  /** The integration provider whose event rows count ("fake", "google"). */
  provider: string;
  nowIso: string;
  horizonIso: string;
  limit: number;
}): Promise<DataResult<CalendarSyncCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_calendar_sync_candidates", {
      p_provider: input.provider,
      p_now: input.nowIso,
      p_horizon: input.horizonIso,
      p_limit: input.limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as CalendarSyncCandidateRow[]).map((row) => ({
        appointmentId: row.appointment_id,
        kind: row.kind === "delete" ? "delete" : "upsert",
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface CalendarEventRowRecord {
  id: string;
  appointmentId: string;
  staffId: string;
  provider: string;
  externalEventId: string;
  syncedStartsAt: string | null;
}

type CalendarEventDbRow = {
  id: string;
  appointment_id: string;
  staff_id: string;
  provider: string;
  external_event_id: string;
  synced_starts_at: string | null;
};

const EVENT_COLUMNS =
  "id, appointment_id, staff_id, provider, external_event_id, synced_starts_at";

/** Every stored external event of one appointment (current and old barbers). */
export async function listCalendarEventRows(
  appointmentId: string,
): Promise<DataResult<CalendarEventRowRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointment_calendar_events")
      .select(EVENT_COLUMNS)
      .eq("appointment_id", appointmentId)
      .order("created_at", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as CalendarEventDbRow[]).map((row) => ({
        id: row.id,
        appointmentId: row.appointment_id,
        staffId: row.staff_id,
        provider: row.provider,
        externalEventId: row.external_event_id,
        syncedStartsAt: row.synced_starts_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/**
 * Inserts or updates the event id for one appointment, barber and provider.
 * The unique key makes a retry an update of the same row, never a second one.
 */
export async function saveCalendarEventRow(input: {
  appointmentId: string;
  staffId: string;
  provider: string;
  externalEventId: string;
  syncedStartsAt: string;
  nowIso: string;
}): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("appointment_calendar_events").upsert(
      {
        appointment_id: input.appointmentId,
        staff_id: input.staffId,
        provider: input.provider,
        external_event_id: input.externalEventId,
        synced_starts_at: input.syncedStartsAt,
        updated_at: input.nowIso,
      },
      { onConflict: "appointment_id,staff_id,provider" },
    );

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

/** Removes the stored id after the external event was deleted. */
export async function removeCalendarEventRow(id: string): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("appointment_calendar_events").delete().eq("id", id);

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

export interface AppointmentCalendarSource {
  id: string;
  staffId: string;
  status: string;
  startsAt: string;
  blockedUntil: string;
  customerName: string;
  serviceNames: string[];
}

type AppointmentSourceRow = {
  id: string;
  staff_id: string;
  status: string;
  starts_at: string;
  blocked_until: string;
  customer_id: string;
};

/** The appointment, customer name and services one calendar event needs. */
export async function findAppointmentCalendarSource(
  id: string,
): Promise<DataResult<AppointmentCalendarSource | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, staff_id, status, starts_at, blocked_until, customer_id")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as AppointmentSourceRow;
    const [customer, services] = await Promise.all([
      admin.from("customers").select("full_name").eq("id", row.customer_id).maybeSingle(),
      admin
        .from("appointment_services")
        .select("service_name")
        .eq("appointment_id", id)
        .order("created_at", { ascending: true }),
    ]);

    if (customer.error || services.error) {
      return FAILED;
    }

    return ok({
      id: row.id,
      staffId: row.staff_id,
      status: row.status,
      startsAt: row.starts_at,
      blockedUntil: row.blocked_until,
      customerName: (customer.data as { full_name: string } | null)?.full_name ?? "Customer",
      serviceNames: ((services.data ?? []) as { service_name: string }[]).map(
        (line) => line.service_name,
      ),
    });
  } catch {
    return FAILED;
  }
}
