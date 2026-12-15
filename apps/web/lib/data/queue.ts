import type { WalkinStatus } from "@/lib/domain/queue";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Walk-in queue and waitlist data layer (Phase 3 T5).
 *
 * Both tables are private: they hold mobile numbers and offer tokens, so every
 * query here uses the server-only service-role client and returns only the
 * columns the services need (docs/SPEC.md §2 rules 2 and 8). Rows are mapped to
 * camelCase; timestamps stay ISO strings in UTC.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export const ACTIVE_QUEUE_STATUSES = ["waiting", "called", "in_service"] as const;

export interface QueueEntryRecord {
  id: string;
  customerId: string | null;
  guestName: string | null;
  guestMobile: string | null;
  serviceId: string;
  serviceName: string;
  pricePaise: number;
  durationMinutes: number;
  staffId: string | null;
  status: WalkinStatus;
  joinedAt: string;
  startedAt: string | null;
  estimatedWaitMinutes: number | null;
  accessTokenHash: string;
}

type ServiceJoin = {
  name: string;
  duration_minutes: number;
  price_paise: number;
};

type QueueRow = {
  id: string;
  customer_id: string | null;
  guest_name: string | null;
  guest_mobile: string | null;
  service_id: string | null;
  staff_id: string | null;
  status: WalkinStatus;
  joined_at: string;
  started_at: string | null;
  estimated_wait_minutes: number | null;
  access_token_hash: string;
  services: ServiceJoin | ServiceJoin[] | null;
};

const QUEUE_SELECT =
  "id, customer_id, guest_name, guest_mobile, service_id, staff_id, status, joined_at, started_at, estimated_wait_minutes, access_token_hash, services(name, duration_minutes, price_paise)";

/**
 * A queue row whose catalogue service was deleted cannot be estimated. The
 * caller treats this as an error rather than inventing a duration.
 */
function mapQueueRow(row: QueueRow): QueueEntryRecord | null {
  const joined = Array.isArray(row.services) ? row.services[0] : row.services;

  if (!row.service_id || !joined || !Number.isInteger(joined.duration_minutes)) {
    return null;
  }

  return {
    id: row.id,
    customerId: row.customer_id,
    guestName: row.guest_name,
    guestMobile: row.guest_mobile,
    serviceId: row.service_id,
    serviceName: joined.name,
    pricePaise: joined.price_paise,
    durationMinutes: joined.duration_minutes,
    staffId: row.staff_id,
    status: row.status,
    joinedAt: row.joined_at,
    startedAt: row.started_at,
    estimatedWaitMinutes: row.estimated_wait_minutes,
    accessTokenHash: row.access_token_hash,
  };
}

function mapQueueRows(rows: readonly QueueRow[]): QueueEntryRecord[] | null {
  const mapped: QueueEntryRecord[] = [];

  for (const row of rows) {
    const entry = mapQueueRow(row);

    if (entry === null) {
      return null;
    }

    mapped.push(entry);
  }

  return mapped;
}

/**
 * Every active row, in fair join order. `in_service` rows come first by time,
 * but the domain engine keeps them in the chair and skips them when placing
 * waiting walk-ins.
 */
export async function listActiveQueueEntries(): Promise<DataResult<QueueEntryRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("walkin_queue")
      .select(QUEUE_SELECT)
      .in("status", [...ACTIVE_QUEUE_STATUSES])
      .order("joined_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      return FAILED;
    }

    const mapped = mapQueueRows((data ?? []) as QueueRow[]);

    return mapped === null ? FAILED : ok(mapped);
  } catch {
    return FAILED;
  }
}

export async function findQueueEntry(id: string): Promise<DataResult<QueueEntryRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("walkin_queue")
      .select(QUEUE_SELECT)
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const mapped = mapQueueRow(data as QueueRow);

    return mapped === null ? FAILED : ok(mapped);
  } catch {
    return FAILED;
  }
}

/**
 * The active entry for a canonical mobile. This is the idempotency signal for
 * a duplicate join: one person has one place in line at a time.
 */
export async function findActiveQueueEntryByMobile(
  mobile: string,
): Promise<DataResult<QueueEntryRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("walkin_queue")
      .select(QUEUE_SELECT)
      .eq("guest_mobile", mobile)
      .in("status", [...ACTIVE_QUEUE_STATUSES])
      .order("joined_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const mapped = mapQueueRow(data as QueueRow);

    return mapped === null ? FAILED : ok(mapped);
  } catch {
    return FAILED;
  }
}

export interface InsertQueueEntryInput {
  guestName: string | null;
  guestMobile: string;
  serviceId: string;
  staffId: string | null;
  joinedAt: string;
  estimatedWaitMinutes: number | null;
  accessTokenHash: string;
}

export type InsertQueueEntryOutcome =
  | { status: "ok"; id: string }
  | { status: "duplicate" }
  | { status: "token_collision" }
  | { status: "error" };

/**
 * Inserts a waiting walk-in. The partial unique indexes on an active mobile and
 * customer are the concurrency guard: two simultaneous joins produce one row.
 */
export async function insertQueueEntry(
  input: InsertQueueEntryInput,
): Promise<InsertQueueEntryOutcome> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return { status: "error" };
  }

  try {
    const { data, error } = await admin
      .from("walkin_queue")
      .insert({
        guest_name: input.guestName,
        guest_mobile: input.guestMobile,
        service_id: input.serviceId,
        staff_id: input.staffId,
        status: "waiting",
        joined_at: input.joinedAt,
        estimated_wait_minutes: input.estimatedWaitMinutes,
        access_token_hash: input.accessTokenHash,
      })
      .select("id")
      .single();

    if (error) {
      if (error.code === "23505") {
        const detail = `${error.message} ${error.details ?? ""}`;

        return detail.includes("access_token_hash")
          ? { status: "token_collision" }
          : { status: "duplicate" };
      }

      return { status: "error" };
    }

    return { status: "ok", id: (data as { id: string }).id };
  } catch {
    return { status: "error" };
  }
}

export interface WaitlistRecord {
  id: string;
  customerId: string;
  serviceId: string | null;
  staffId: string | null;
  desiredFrom: string;
  desiredTo: string;
  status: string;
  offerExpiresAt: string | null;
  offeredAppointmentId: string | null;
  claimTokenHash: string;
  createdAt: string;
}

type WaitlistRow = {
  id: string;
  customer_id: string;
  service_id: string | null;
  staff_id: string | null;
  desired_from: string;
  desired_to: string;
  status: string;
  offer_expires_at: string | null;
  offered_appointment_id: string | null;
  claim_token_hash: string;
  created_at: string;
};

function mapWaitlistRow(row: WaitlistRow): WaitlistRecord {
  return {
    id: row.id,
    customerId: row.customer_id,
    serviceId: row.service_id,
    staffId: row.staff_id,
    desiredFrom: row.desired_from,
    desiredTo: row.desired_to,
    status: row.status,
    offerExpiresAt: row.offer_expires_at,
    offeredAppointmentId: row.offered_appointment_id,
    claimTokenHash: row.claim_token_hash,
    createdAt: row.created_at,
  };
}

const WAITLIST_SELECT =
  "id, customer_id, service_id, staff_id, desired_from, desired_to, status, offer_expires_at, offered_appointment_id, claim_token_hash, created_at";

export interface InsertWaitlistEntryInput {
  customerId: string;
  serviceId: string;
  staffId: string | null;
  desiredFrom: string;
  desiredTo: string;
  claimTokenHash: string;
}

export type InsertWaitlistOutcome =
  | { status: "ok"; id: string }
  | { status: "duplicate" }
  | { status: "token_collision" }
  | { status: "error" };

export async function insertWaitlistEntry(
  input: InsertWaitlistEntryInput,
): Promise<InsertWaitlistOutcome> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return { status: "error" };
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .insert({
        customer_id: input.customerId,
        service_id: input.serviceId,
        staff_id: input.staffId,
        desired_from: input.desiredFrom,
        desired_to: input.desiredTo,
        status: "waiting",
        claim_token_hash: input.claimTokenHash,
      })
      .select("id")
      .single();

    if (error) {
      if (error.code === "23505") {
        const detail = `${error.message} ${error.details ?? ""}`;

        return detail.includes("claim_token_hash")
          ? { status: "token_collision" }
          : { status: "duplicate" };
      }

      return { status: "error" };
    }

    return { status: "ok", id: (data as { id: string }).id };
  } catch {
    return { status: "error" };
  }
}

export async function findWaitlistEntry(id: string): Promise<DataResult<WaitlistRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .select(WAITLIST_SELECT)
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapWaitlistRow(data as WaitlistRow) : null);
  } catch {
    return FAILED;
  }
}

/**
 * The active waitlist entry for one customer and service, if any. This is the
 * idempotency signal for a duplicate join: one active place in line at a time.
 */
export async function findActiveWaitlistEntry(
  customerId: string,
  serviceId: string,
): Promise<DataResult<WaitlistRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .select(WAITLIST_SELECT)
      .eq("customer_id", customerId)
      .eq("service_id", serviceId)
      .in("status", ["waiting", "offered"])
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapWaitlistRow(data as WaitlistRow) : null);
  } catch {
    return FAILED;
  }
}

/**
 * The next waiting entries that fit one freed slot. Staff null on the row
 * means any barber. The caller tries them in order because the exclusion
 * constraint can still reject the first candidate.
 */
export async function listWaitlistCandidates(
  serviceId: string,
  startsAtIso: string,
  staffId: string,
): Promise<DataResult<WaitlistRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .select(WAITLIST_SELECT)
      .eq("service_id", serviceId)
      .eq("status", "waiting")
      .lte("desired_from", startsAtIso)
      .gte("desired_to", startsAtIso)
      .or(`staff_id.is.null,staff_id.eq.${staffId}`)
      .order("created_at", { ascending: true })
      .limit(5);

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as WaitlistRow[]).map(mapWaitlistRow));
  } catch {
    return FAILED;
  }
}

/** waiting -> offered, but only for the request that wins the conditional update. */
export async function markWaitlistOffered(input: {
  id: string;
  appointmentId: string;
  expiresAt: string;
}): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .update({
        status: "offered",
        offered_appointment_id: input.appointmentId,
        offer_expires_at: input.expiresAt,
      })
      .eq("id", input.id)
      .eq("status", "waiting")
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
 * offered -> claimed is the single atomic step. Two claims of the same offer
 * race here; exactly one update matches `status = 'offered'` and an unexpired
 * expiry, so exactly one caller wins.
 */
export async function claimWaitlistOffer(id: string, nowIso: string): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .update({ status: "claimed", offer_expires_at: null })
      .eq("id", id)
      .eq("status", "offered")
      .gt("offer_expires_at", nowIso)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/** Compensates a claim whose hold could no longer be confirmed. */
export async function closeWaitlistOffer(id: string): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin
      .from("waitlist")
      .update({ status: "expired", offer_expires_at: null })
      .eq("id", id)
      .eq("status", "claimed");

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

/** offered rows past their window become expired; safe to run concurrently. */
export async function expireStaleWaitlistOffers(nowIso: string): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("waitlist")
      .update({ status: "expired" })
      .eq("status", "offered")
      .lte("offer_expires_at", nowIso)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length);
  } catch {
    return FAILED;
  }
}
