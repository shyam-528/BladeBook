import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Data layer for the admin Customers area (Phase 6 T4).
 *
 * Reads go through the signed-in staff member's Supabase client, so
 * row-level security is the second line of defence behind the role checks in
 * lib/server/admin-customers.ts: the owner and receptionist see every customer,
 * while `customers_barber_select` limits a barber to customers of their own
 * appointments. The service-role key is only used by the audit write (through
 * lib/data/booking.ts), never to read customer data.
 *
 * Rows are mapped to camelCase; money stays integer paise and timestamps stay
 * ISO strings in UTC. The raw mobile is returned here (the server needs it) but
 * the service masks it before anything reaches a page.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

/** The consent types the Customers screens show. */
export const CUSTOMER_CONSENT_TYPES = ["booking_messages", "marketing_messages"] as const;

/** Statuses that make an appointment count as upcoming for a customer. */
export const UPCOMING_STATUSES = ["confirmed", "checked_in"] as const;

/** Statuses that make an appointment part of the past history. */
export const HISTORY_STATUSES = ["completed", "cancelled", "no_show"] as const;

/** How many past appointments and upcoming bookings the detail page loads. */
export const CUSTOMER_HISTORY_LIMIT = 20;
export const CUSTOMER_UPCOMING_LIMIT = 10;

// ---------------------------------------------------------------------------
// Shared row shapes
// ---------------------------------------------------------------------------

type CustomerBaseRow = { id: string; login_id: string | null; full_name: string; mobile: string };

type AppointmentSummaryRow = {
  customer_id: string;
  status: string;
  starts_at: string;
};

type ConsentSummaryRow = { customer_id: string; type: string; granted: boolean };

export interface CustomerConsentRow {
  type: string;
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface CustomerListRowData {
  id: string;
  loginId: string | null;
  fullName: string;
  mobile: string;
  upcomingCount: number;
  lastVisitAt: string | null;
  noShowCount: number;
  consents: { type: string; granted: boolean }[];
}

export interface CustomerListPageData {
  rows: CustomerListRowData[];
  total: number;
}

export interface SearchCustomerRowsInput {
  /** PostgREST `or` filter from planCustomerSearch, or null for everyone. */
  filter: string | null;
  /** Inclusive zero-based range. */
  from: number;
  to: number;
  /** The service's clock, for upcoming counts. */
  nowIso: string;
}

/**
 * One page of customers plus the per-row summary the list shows. The page of
 * customers is read first, then their appointments and consents in two
 * batched queries (never one query per row).
 */
export async function searchCustomerRows(
  input: SearchCustomerRowsInput,
): Promise<DataResult<CustomerListPageData>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    let query = client
      .from("customers")
      .select("id, login_id, full_name, mobile", { count: "exact" });

    if (input.filter !== null) {
      query = query.or(input.filter);
    }

    const { data, error, count } = await query
      .order("full_name", { ascending: true })
      .order("id", { ascending: true })
      .range(input.from, input.to);

    if (error) {
      return FAILED;
    }

    const rows = (data ?? []) as CustomerBaseRow[];
    const total = count ?? rows.length;

    if (rows.length === 0) {
      return ok({ rows: [], total });
    }

    const ids = rows.map((row) => row.id);

    const [appointments, consents] = await Promise.all([
      client
        .from("appointments")
        .select("customer_id, status, starts_at")
        .in("customer_id", ids)
        .in("status", [...UPCOMING_STATUSES, "completed", "no_show"]),
      client
        .from("consents")
        .select("customer_id, type, granted")
        .in("customer_id", ids)
        .in("type", [...CUSTOMER_CONSENT_TYPES]),
    ]);

    if (appointments.error || consents.error) {
      return FAILED;
    }

    const stats = new Map<
      string,
      { upcoming: number; lastVisitMs: number | null; noShows: number }
    >();

    for (const row of (appointments.data ?? []) as AppointmentSummaryRow[]) {
      const current = stats.get(row.customer_id) ?? {
        upcoming: 0,
        lastVisitMs: null,
        noShows: 0,
      };
      const startsMs = Date.parse(row.starts_at);

      if (
        (UPCOMING_STATUSES as readonly string[]).includes(row.status) &&
        Number.isFinite(startsMs) &&
        startsMs >= Date.parse(input.nowIso)
      ) {
        current.upcoming += 1;
      }

      if (
        row.status === "completed" &&
        Number.isFinite(startsMs) &&
        (current.lastVisitMs === null || startsMs > current.lastVisitMs)
      ) {
        current.lastVisitMs = startsMs;
      }

      if (row.status === "no_show") {
        current.noShows += 1;
      }

      stats.set(row.customer_id, current);
    }

    const consentRows = new Map<string, { type: string; granted: boolean }[]>();

    for (const row of (consents.data ?? []) as ConsentSummaryRow[]) {
      const list = consentRows.get(row.customer_id) ?? [];
      list.push({ type: row.type, granted: row.granted });
      consentRows.set(row.customer_id, list);
    }

    return ok({
      rows: rows.map((row) => {
        const summary = stats.get(row.id);
        const lastVisitMs = summary?.lastVisitMs ?? null;

        return {
          id: row.id,
          loginId: row.login_id,
          fullName: row.full_name,
          mobile: row.mobile,
          upcomingCount: summary?.upcoming ?? 0,
          lastVisitAt: lastVisitMs === null ? null : new Date(lastVisitMs).toISOString(),
          noShowCount: summary?.noShows ?? 0,
          consents: consentRows.get(row.id) ?? [],
        };
      }),
      total,
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export interface CustomerAppointmentData {
  id: string;
  status: string;
  startsAt: string;
  pricePaise: number;
  staffName: string | null;
  services: string[];
}

export interface CustomerDetailData {
  id: string;
  loginId: string | null;
  fullName: string;
  mobile: string;
  notes: string | null;
  createdAt: string;
  upcoming: CustomerAppointmentData[];
  history: CustomerAppointmentData[];
  consents: CustomerConsentRow[];
  noShowCount: number;
  lastVisitAt: string | null;
  totalVisits: number;
}

type CustomerDetailRow = CustomerBaseRow & { notes: string | null; created_at: string };

type AppointmentDetailRow = {
  id: string;
  status: string;
  starts_at: string;
  price_paise: number;
  staff_id: string;
};

type ServiceLineRow = { appointment_id: string; service_name: string; quantity: number };
type StaffNameRow = { id: string; display_name: string };
type ConsentDetailRow = {
  type: string;
  granted: boolean;
  granted_at: string | null;
  revoked_at: string | null;
};

/**
 * One customer with everything the detail page shows: upcoming bookings, the
 * last 20 past appointments, consent state, the no-show count and the last
 * completed visit. Returns null when RLS hides the row (unknown customer).
 */
export async function findCustomerDetailRow(
  id: string,
  nowIso: string,
): Promise<DataResult<CustomerDetailData | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data: customer, error } = await client
      .from("customers")
      .select("id, login_id, full_name, mobile, notes, created_at")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!customer) {
      return ok(null);
    }

    const row = customer as CustomerDetailRow;

    const [upcoming, history, noShow, lastVisit, visits, consents] = await Promise.all([
      client
        .from("appointments")
        .select("id, status, starts_at, price_paise, staff_id")
        .eq("customer_id", id)
        .in("status", [...UPCOMING_STATUSES])
        .gte("starts_at", nowIso)
        .order("starts_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(CUSTOMER_UPCOMING_LIMIT),
      client
        .from("appointments")
        .select("id, status, starts_at, price_paise, staff_id")
        .eq("customer_id", id)
        .in("status", [...HISTORY_STATUSES])
        .order("starts_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(CUSTOMER_HISTORY_LIMIT),
      client
        .from("appointments")
        .select("id", { count: "exact", head: true })
        .eq("customer_id", id)
        .eq("status", "no_show"),
      client
        .from("appointments")
        .select("starts_at")
        .eq("customer_id", id)
        .eq("status", "completed")
        .order("starts_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      client
        .from("appointments")
        .select("id", { count: "exact", head: true })
        .eq("customer_id", id)
        .eq("status", "completed"),
      client
        .from("consents")
        .select("type, granted, granted_at, revoked_at")
        .eq("customer_id", id)
        .in("type", [...CUSTOMER_CONSENT_TYPES]),
    ]);

    if (
      upcoming.error ||
      history.error ||
      noShow.error ||
      lastVisit.error ||
      visits.error ||
      consents.error
    ) {
      return FAILED;
    }

    const upcomingRows = (upcoming.data ?? []) as AppointmentDetailRow[];
    const historyRows = (history.data ?? []) as AppointmentDetailRow[];
    const allRows = [...upcomingRows, ...historyRows];
    const appointmentIds = allRows.map((appointment) => appointment.id);
    const staffIds = [...new Set(allRows.map((appointment) => appointment.staff_id))];

    const [serviceLines, staff] = await Promise.all([
      appointmentIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : client
            .from("appointment_services")
            .select("appointment_id, service_name, quantity")
            .in("appointment_id", appointmentIds)
            .order("created_at", { ascending: true }),
      staffIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : client.from("staff").select("id, display_name").in("id", staffIds),
    ]);

    if (serviceLines.error || staff.error) {
      return FAILED;
    }

    const servicesByAppointment = new Map<string, string[]>();

    for (const line of (serviceLines.data ?? []) as ServiceLineRow[]) {
      const list = servicesByAppointment.get(line.appointment_id) ?? [];

      for (let index = 0; index < line.quantity; index += 1) {
        list.push(line.service_name);
      }

      servicesByAppointment.set(line.appointment_id, list);
    }

    const staffById = new Map(
      ((staff.data ?? []) as StaffNameRow[]).map((member) => [member.id, member.display_name]),
    );

    const toAppointment = (appointment: AppointmentDetailRow): CustomerAppointmentData => ({
      id: appointment.id,
      status: appointment.status,
      startsAt: appointment.starts_at,
      pricePaise: appointment.price_paise,
      staffName: staffById.get(appointment.staff_id) ?? null,
      services: servicesByAppointment.get(appointment.id) ?? [],
    });

    const lastVisitRow = lastVisit.data as { starts_at: string } | null;

    return ok({
      id: row.id,
      loginId: row.login_id,
      fullName: row.full_name,
      mobile: row.mobile,
      notes: row.notes,
      createdAt: row.created_at,
      upcoming: upcomingRows.map(toAppointment),
      history: historyRows.map(toAppointment),
      consents: ((consents.data ?? []) as ConsentDetailRow[]).map((consent) => ({
        type: consent.type,
        granted: consent.granted,
        grantedAt: consent.granted_at,
        revokedAt: consent.revoked_at,
      })),
      noShowCount: noShow.count ?? 0,
      lastVisitAt: lastVisitRow?.starts_at ?? null,
      totalVisits: visits.count ?? 0,
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Writes and the audited reveal read
// ---------------------------------------------------------------------------

/** The raw mobile for one visible customer, or null when RLS hides it. */
export async function findCustomerMobile(
  id: string,
): Promise<DataResult<{ fullName: string; mobile: string } | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("customers")
      .select("full_name, mobile")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as { full_name: string; mobile: string };

    return ok({ fullName: row.full_name, mobile: row.mobile });
  } catch {
    return FAILED;
  }
}

/** The stored style note, for the audit before/after and the existence check. */
export async function findCustomerNote(
  id: string,
): Promise<DataResult<{ notes: string | null } | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("customers")
      .select("notes")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    return ok({ notes: (data as { notes: string | null }).notes });
  } catch {
    return FAILED;
  }
}

/**
 * Writes the style note. RLS allows this for the owner only; a receptionist
 * would update zero rows (the service refuses first, with a readable error).
 */
export async function updateCustomerNotes(
  id: string,
  notes: string | null,
): Promise<DataResult<boolean>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("customers")
      .update({ notes })
      .eq("id", id)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}
