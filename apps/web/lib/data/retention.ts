import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Retention and marketing persistence (Phase 7 T3).
 *
 * Service-role only: the due scan runs across every customer from the job
 * runner, and the feedback page proves itself with a bearer token instead of a
 * Supabase session (lib/supabase/admin.ts). The candidate reads are SQL
 * functions because their anti-joins against the outbox are not portable to
 * PostgREST and filtering after a plain list would starve the scan.
 *
 * `now` is always passed in as an ISO instant; nothing here reads the clock.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

// ---------------------------------------------------------------------------
// A15: completed visits and the private feedback token
// ---------------------------------------------------------------------------

export interface ThankYouCandidateRecord {
  id: string;
  customerId: string;
  completedAt: string;
}

type ThankYouCandidateRow = {
  id: string;
  customer_id: string;
  completed_at: string;
};

/** Completed visits in the A15 window with no thank-you row yet. */
export async function listThankYouCandidates(input: {
  fromIso: string;
  toIso: string;
  limit: number;
}): Promise<DataResult<ThankYouCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_completed_appointments_missing_a15", {
      p_from: input.fromIso,
      p_to: input.toIso,
      p_limit: input.limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as ThankYouCandidateRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        completedAt: row.completed_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

/**
 * Stores the feedback token digest on the appointment, once. Returns true when
 * this call stored it; false when a token already existed (another scan won,
 * or a previous pass stored it). The raw token is never written here.
 */
export async function storeFeedbackTokenHash(
  appointmentId: string,
  tokenHash: string,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .update({ feedback_token_hash: tokenHash })
      .eq("id", appointmentId)
      .is("feedback_token_hash", null)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

export interface FeedbackAppointmentRecord {
  id: string;
  customerId: string;
  status: string;
  startsAt: string;
  completedAt: string | null;
}

type FeedbackAppointmentRow = {
  id: string;
  customer_id: string;
  status: string;
  starts_at: string;
  completed_at: string | null;
};

/** The one appointment a presented feedback token belongs to, or null. */
export async function findAppointmentByFeedbackTokenHash(
  tokenHash: string,
): Promise<DataResult<FeedbackAppointmentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, customer_id, status, starts_at, completed_at")
      .eq("feedback_token_hash", tokenHash)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as FeedbackAppointmentRow;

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

export interface FeedbackRecord {
  id: string;
  rating: number;
  comment: string | null;
}

type FeedbackRow = { id: string; rating: number; comment: string | null };

/**
 * Inserts the private feedback for a visit. The unique appointment_id makes a
 * resubmit a duplicate: the existing row is returned with `inserted: false`,
 * so a retry never writes twice and never re-alerts the owner.
 */
export async function insertFeedback(input: {
  appointmentId: string;
  customerId: string;
  rating: number;
  comment: string | null;
}): Promise<DataResult<{ feedback: FeedbackRecord; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("feedback")
      .insert({
        appointment_id: input.appointmentId,
        customer_id: input.customerId,
        rating: input.rating,
        comment: input.comment,
      })
      .select("id, rating, comment")
      .single();

    if (!error) {
      return ok({ feedback: data as FeedbackRow, inserted: true });
    }

    if (error.code === "23505") {
      const existing = await admin
        .from("feedback")
        .select("id, rating, comment")
        .eq("appointment_id", input.appointmentId)
        .maybeSingle();

      if (existing.error) {
        return FAILED;
      }

      if (existing.data) {
        return ok({ feedback: existing.data as FeedbackRow, inserted: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** The feedback already submitted for a visit, if any (page state). */
export async function findFeedbackForAppointment(
  appointmentId: string,
): Promise<DataResult<FeedbackRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("feedback")
      .select("id, rating, comment")
      .eq("appointment_id", appointmentId)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? (data as FeedbackRow) : null);
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// A17/A18: inactive customers
// ---------------------------------------------------------------------------

export interface RetentionCandidateRecord {
  customerId: string;
  lastAppointmentId: string;
  lastCompletedAt: string;
  staffId: string | null;
  staffName: string | null;
  serviceSlug: string | null;
}

type RetentionCandidateRow = {
  customer_id: string;
  last_appointment_id: string;
  last_completed_at: string;
  staff_id: string | null;
  staff_name: string | null;
  service_slug: string | null;
};

/** Customers whose last visit is in the day window, with nothing booked. */
export async function listRetentionCandidates(input: {
  rulePrefix: string;
  minDays: number;
  maxDays: number;
  nowIso: string;
  limit: number;
}): Promise<DataResult<RetentionCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_retention_candidates", {
      p_rule_prefix: input.rulePrefix,
      p_min_days: input.minDays,
      p_max_days: input.maxDays,
      p_now: input.nowIso,
      p_limit: input.limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as RetentionCandidateRow[]).map((row) => ({
        customerId: row.customer_id,
        lastAppointmentId: row.last_appointment_id,
        lastCompletedAt: row.last_completed_at,
        staffId: row.staff_id,
        staffName: row.staff_name,
        serviceSlug: row.service_slug,
      })),
    );
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// A19: festival greeting
// ---------------------------------------------------------------------------

export interface FestivalCandidateRecord {
  customerId: string;
  fullName: string;
  mobile: string;
}

type FestivalCandidateRow = { customer_id: string; full_name: string; mobile: string };

/** Marketing-opted-in customers without this festival's greeting yet. */
export async function listFestivalCandidates(input: {
  dedupePrefix: string;
  limit: number;
}): Promise<DataResult<FestivalCandidateRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("list_festival_greeting_candidates", {
      p_dedupe_prefix: input.dedupePrefix,
      p_limit: input.limit,
    });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as FestivalCandidateRow[]).map((row) => ({
        customerId: row.customer_id,
        fullName: row.full_name,
        mobile: row.mobile,
      })),
    );
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Owner configuration
// ---------------------------------------------------------------------------

/** The raw `settings` values the retention automations read, by key. */
export async function readRetentionSettingValues(
  keys: readonly string[],
): Promise<DataResult<Map<string, unknown>>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("settings")
      .select("key, value")
      .in("key", [...keys]);

    if (error) {
      return FAILED;
    }

    return ok(new Map(((data ?? []) as { key: string; value: unknown }[]).map((row) => [row.key, row.value])));
  } catch {
    return FAILED;
  }
}
