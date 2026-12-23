import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { LoyaltyEntryKind } from "@/lib/domain/loyalty";

/**
 * Loyalty ledger and referral persistence (Phase 7 T2).
 *
 * Service-role only: the /me endpoints prove the customer with a signed
 * session token and the completion hook runs from the staff flow
 * (lib/supabase/admin.ts). `loyalty_ledger` is append-only - this module only
 * ever inserts - and the unique index on (customer_id, appointment_id, kind)
 * is the idempotency guard for replays.
 *
 * `now` is always passed in as an ISO instant; nothing here reads the clock.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export interface LoyaltyEntryRecord {
  id: string;
  kind: LoyaltyEntryKind;
  points: number;
  reason: string | null;
  appointmentId: string | null;
  createdAt: string;
}

type LoyaltyEntryRow = {
  id: string;
  kind: LoyaltyEntryKind;
  points: number;
  reason: string | null;
  appointment_id: string | null;
  created_at: string;
};

export interface InsertLoyaltyEntryInput {
  customerId: string;
  /** The visit (or qualifying appointment) this entry belongs to. */
  appointmentId: string | null;
  kind: LoyaltyEntryKind;
  points: number;
  reason: string;
}

/**
 * Appends one ledger entry. A duplicate (same customer, appointment and kind)
 * is reported as `inserted: false`, never as an error: that is a replay.
 */
export async function insertLoyaltyEntry(
  input: InsertLoyaltyEntryInput,
): Promise<DataResult<{ id: string; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("loyalty_ledger")
      .insert({
        customer_id: input.customerId,
        appointment_id: input.appointmentId,
        kind: input.kind,
        points: input.points,
        reason: input.reason,
      })
      .select("id")
      .single();

    if (!error) {
      return ok({ id: (data as { id: string }).id, inserted: true });
    }

    if (error.code === "23505") {
      if (input.appointmentId === null) {
        // The partial unique index only covers rows with an appointment; a
        // conflict without one is not ours to interpret.
        return FAILED;
      }

      const existing = await admin
        .from("loyalty_ledger")
        .select("id")
        .eq("customer_id", input.customerId)
        .eq("kind", input.kind)
        .eq("appointment_id", input.appointmentId)
        .maybeSingle();

      if (!existing.error && existing.data) {
        return ok({ id: (existing.data as { id: string }).id, inserted: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** One customer's ledger, newest first. */
export async function listLoyaltyEntries(
  customerId: string,
  limit: number,
): Promise<DataResult<LoyaltyEntryRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("loyalty_ledger")
      .select("id, kind, points, reason, appointment_id, created_at")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(Math.max(1, Math.min(limit, 500)));

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as LoyaltyEntryRow[]).map((row) => ({
        id: row.id,
        kind: row.kind,
        points: row.points,
        reason: row.reason,
        appointmentId: row.appointment_id,
        createdAt: row.created_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

export type ReferralStatus = "pending" | "qualified" | "rewarded" | "expired";

export interface ReferralRecord {
  id: string;
  referrerCustomerId: string;
  referredCustomerId: string;
  status: ReferralStatus;
  rewardPoints: number;
  qualifiedAt: string | null;
  rewardedAt: string | null;
  createdAt: string;
}

type ReferralRow = {
  id: string;
  referrer_customer_id: string;
  referred_customer_id: string;
  status: ReferralStatus;
  reward_points: number;
  qualified_at: string | null;
  rewarded_at: string | null;
  created_at: string;
};

const REFERRAL_COLUMNS =
  "id, referrer_customer_id, referred_customer_id, status, reward_points, qualified_at, rewarded_at, created_at";

function mapReferral(row: ReferralRow): ReferralRecord {
  return {
    id: row.id,
    referrerCustomerId: row.referrer_customer_id,
    referredCustomerId: row.referred_customer_id,
    status: row.status,
    rewardPoints: row.reward_points,
    qualifiedAt: row.qualified_at,
    rewardedAt: row.rewarded_at,
    createdAt: row.created_at,
  };
}

/**
 * Inserts a referral for a friend. The unique referred_customer_id means a
 * friend can only ever be referred once; a duplicate is a normal answer
 * (`duplicate`), not an error, so the API can stay non-committal.
 */
export async function insertReferral(input: {
  referrerCustomerId: string;
  referredCustomerId: string;
}): Promise<DataResult<"inserted" | "duplicate">> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("referrals").insert({
      referrer_customer_id: input.referrerCustomerId,
      referred_customer_id: input.referredCustomerId,
    });

    if (!error) {
      return ok("inserted");
    }

    return error.code === "23505" ? ok("duplicate") : FAILED;
  } catch {
    return FAILED;
  }
}

/** The one referral naming this customer as the friend, if any. */
export async function findReferralForReferredCustomer(
  customerId: string,
): Promise<DataResult<ReferralRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("referrals")
      .select(REFERRAL_COLUMNS)
      .eq("referred_customer_id", customerId)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapReferral(data as ReferralRow) : null);
  } catch {
    return FAILED;
  }
}

/** Referrals still waiting for their friend's first paid visit (or its credit). */
export async function listOpenReferrals(limit: number): Promise<DataResult<ReferralRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("referrals")
      .select(REFERRAL_COLUMNS)
      .in("status", ["pending", "qualified"])
      .order("created_at", { ascending: true })
      .limit(Math.max(1, Math.min(limit, 100)));

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as ReferralRow[]).map(mapReferral));
  } catch {
    return FAILED;
  }
}

/** pending -> qualified, guarded, so exactly one request qualifies a referral. */
export async function markReferralQualified(
  id: string,
  nowIso: string,
): Promise<DataResult<boolean>> {
  return guardedReferralUpdate(id, { status: "qualified", qualified_at: nowIso }, ["pending"]);
}

/** qualified -> rewarded, guarded, so exactly one request pays it out. */
export async function markReferralRewarded(
  id: string,
  rewardPoints: number,
  nowIso: string,
): Promise<DataResult<boolean>> {
  return guardedReferralUpdate(
    id,
    { status: "rewarded", reward_points: rewardPoints, rewarded_at: nowIso },
    ["qualified"],
  );
}

/**
 * pending -> expired for a referral that can never qualify (made after the
 * friend's first paid visit). Keeps the healing sweep from rescanning it.
 */
export async function markReferralExpired(id: string): Promise<DataResult<boolean>> {
  return guardedReferralUpdate(id, { status: "expired" }, ["pending"]);
}

async function guardedReferralUpdate(
  id: string,
  update: Record<string, unknown>,
  from: readonly ReferralStatus[],
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("referrals")
      .update(update)
      .eq("id", id)
      .in("status", [...from])
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/** How many referrals a customer has made, by status (for the loyalty page). */
export async function countReferralsFor(
  customerId: string,
): Promise<DataResult<{ invited: number; rewarded: number }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("referrals")
      .select("status")
      .eq("referrer_customer_id", customerId);

    if (error) {
      return FAILED;
    }

    const rows = (data ?? []) as { status: string }[];

    return ok({
      invited: rows.length,
      rewarded: rows.filter((row) => row.status === "rewarded").length,
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Visit facts the loyalty/referral rules need
// ---------------------------------------------------------------------------

export interface VisitAppointmentRecord {
  id: string;
  customerId: string;
  status: string;
  startsAt: string;
  completedAt: string | null;
}

type VisitAppointmentRow = {
  id: string;
  customer_id: string;
  status: string;
  starts_at: string;
  completed_at: string | null;
};

/** One appointment as the reward rules see it. */
export async function findVisitAppointment(
  id: string,
): Promise<DataResult<VisitAppointmentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, customer_id, status, starts_at, completed_at")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as VisitAppointmentRow;

    return ok({
      id: row.id,
      customerId: row.customer_id,
      status: row.status,
      startsAt: row.starts_at,
      completedAt: row.completed_at,
    });
  } catch {
    return FAILED;
  }
}

/** The customer's completed visits, earliest start first (first-visit check). */
export async function listCompletedVisits(
  customerId: string,
  limit: number,
): Promise<DataResult<VisitAppointmentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, customer_id, status, starts_at, completed_at")
      .eq("customer_id", customerId)
      .eq("status", "completed")
      .order("starts_at", { ascending: true })
      .limit(Math.max(1, Math.min(limit, 100)));

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as VisitAppointmentRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        status: row.status,
        startsAt: row.starts_at,
        completedAt: row.completed_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/** The payment statuses of one appointment, for the "was it paid" rule. */
export async function listAppointmentPaymentStatuses(
  appointmentId: string,
): Promise<DataResult<string[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("payments")
      .select("status")
      .eq("appointment_id", appointmentId);

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { status: string }[]).map((row) => row.status));
  } catch {
    return FAILED;
  }
}

/**
 * Completed appointments with no `earn` entry yet, oldest completion first.
 * Backed by `list_completed_appointments_missing_loyalty` (the Phase 7 T2
 * migration): the anti-join lives in the database because PostgREST has no
 * portable NOT EXISTS, and filtering after a plain list would starve the
 * sweep on the first page forever.
 */
export async function listCompletedAppointmentsMissingLoyalty(
  limit: number,
): Promise<DataResult<VisitAppointmentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_completed_appointments_missing_loyalty", {
      p_limit: limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as VisitAppointmentRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        status: row.status,
        startsAt: row.starts_at,
        completedAt: row.completed_at,
      })),
    );
  } catch {
    return FAILED;
  }
}
