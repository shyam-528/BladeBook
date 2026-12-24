import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { scrubOutboxPayload } from "@/lib/automation/payload-scrub";

/**
 * Outbox worker persistence (Phase 5 T1).
 *
 * Every write here is conditional on the row still being owned by this worker
 * (`status = 'processing' and locked_by = <worker>`), so two workers can never
 * both advance the same row. The functions return `false` when the condition
 * did not match (the lease was lost), which the worker treats as "stop, do not
 * send".
 *
 * The state machine and its at-most-once guarantee are documented in the
 * migration `20261216100000_outbox_worker.sql` and in
 * lib/server/outbox-worker.ts. `now` is always passed in as an ISO instant.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export interface ClaimedOutboxRow {
  id: string;
  dedupeKey: string;
  customerId: string | null;
  appointmentId: string | null;
  templateId: string | null;
  channel: string;
  recipient: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  sendStartedAt: string | null;
  messageKind: string;
}

type OutboxRow = {
  id: string;
  dedupe_key: string;
  customer_id: string | null;
  appointment_id: string | null;
  template_id: string | null;
  channel: string;
  recipient: string;
  payload: unknown;
  status: string;
  attempts: number;
  max_attempts: number;
  send_started_at: string | null;
  message_kind: string;
};

function asPayload(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapRow(row: OutboxRow): ClaimedOutboxRow {
  return {
    id: row.id,
    dedupeKey: row.dedupe_key,
    customerId: row.customer_id,
    appointmentId: row.appointment_id,
    templateId: row.template_id,
    channel: row.channel,
    recipient: row.recipient,
    payload: asPayload(row.payload),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    sendStartedAt: row.send_started_at,
    messageKind: row.message_kind,
  };
}

/**
 * Claims up to `limit` due rows through the `claim_notification_outbox` RPC
 * (`FOR UPDATE SKIP LOCKED`; concurrent workers get disjoint rows).
 */
export async function claimOutboxBatch(input: {
  workerId: string;
  limit: number;
  nowIso: string;
}): Promise<DataResult<ClaimedOutboxRow[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("claim_notification_outbox", {
      p_worker_id: input.workerId,
      p_limit: input.limit,
      p_now: input.nowIso,
    });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as OutboxRow[]).map(mapRow));
  } catch {
    return FAILED;
  }
}

export interface StaleOutboxLease {
  id: string;
  lockedBy: string;
  attempts: number;
  maxAttempts: number;
  sendStartedAt: string | null;
  /** Current payload, so a terminal (dead-letter) recovery can scrub it. */
  payload: Record<string, unknown>;
}

/** Processing rows whose lease expired (the worker crashed or hung). */
export async function listStaleOutboxLeases(input: {
  lockedBeforeIso: string;
  limit: number;
}): Promise<DataResult<StaleOutboxLease[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .select("id, locked_by, attempts, max_attempts, send_started_at, payload")
      .eq("status", "processing")
      .lt("locked_at", input.lockedBeforeIso)
      .order("locked_at", { ascending: true })
      .limit(input.limit);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as {
        id: string;
        locked_by: string | null;
        attempts: number;
        max_attempts: number;
        send_started_at: string | null;
        payload: unknown;
      }[]).map((row) => ({
        id: row.id,
        lockedBy: row.locked_by ?? "",
        attempts: row.attempts,
        maxAttempts: row.max_attempts,
        sendStartedAt: row.send_started_at,
        payload: asPayload(row.payload),
      })),
    );
  } catch {
    return FAILED;
  }
}

/** Reserve the customer's monthly allowance in the same write as starting the send. */
export async function reserveMarketingSend(input: {
  id: string;
  workerId: string;
  nowIso: string;
}) {
  const admin = getSupabaseAdminClient();
  if (!admin) return "lost";
  try {
    const { data, error } = await admin.rpc("reserve_marketing_send", {
      p_id: input.id,
      p_worker: input.workerId,
      p_now: input.nowIso,
    });
    if (error) return "lost";
    switch (data) {
      case "started":
        return "started";
      case "quiet_hours":
        return "quiet_hours";
      case "marketing_cap_reached":
        return "marketing_cap_reached";
      case "marketing_consent_missing":
        return "marketing_consent_missing";
      default:
        return "lost";
    }
  } catch {
    return "lost";
  }
}

/**
 * Marks the send as started. True only for the worker that still owns the row,
 * so a worker whose lease was recovered aborts before calling the provider.
 */
export async function markOutboxSendStarted(input: {
  id: string;
  workerId: string;
  nowIso: string;
}): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .update({ send_started_at: input.nowIso, locked_at: input.nowIso })
      .eq("id", input.id)
      .eq("status", "processing")
      .eq("locked_by", input.workerId)
      .is("send_started_at", null)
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
 * Records the accepted send. False when the lease was lost meanwhile.
 *
 * `sent` is terminal: when the caller supplies the row's payload it is
 * written back scrubbed (see scrubOutboxPayload), so a raw manage token in
 * `calendar_line` is not retained after the send decision.
 */
export async function markOutboxSent(input: {
  id: string;
  workerId: string;
  providerMessageId: string;
  nowIso: string;
  payload?: Record<string, unknown>;
}): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .update({
        status: "sent",
        sent_at: input.nowIso,
        provider_message_id: input.providerMessageId,
        locked_at: null,
        locked_by: null,
        ...(input.payload === undefined
          ? {}
          : { payload: scrubOutboxPayload(input.payload) }),
      })
      .eq("id", input.id)
      .eq("status", "processing")
      .eq("locked_by", input.workerId)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

/** Returns the row to pending with the next backoff time. */
export async function markOutboxRetry(input: {
  id: string;
  workerId: string;
  scheduledAtIso: string;
  error: string;
}): Promise<DataResult<boolean>> {
  return markOwnedRow(input.id, input.workerId, {
    status: "pending",
    scheduled_at: input.scheduledAtIso,
    last_error: input.error,
    locked_at: null,
    locked_by: null,
    send_started_at: null,
  });
}

/** Reschedules a marketing message out of quiet hours without consuming an attempt. */
export async function deferOutboxRow(input: {
  id: string;
  workerId: string;
  scheduledAtIso: string;
  attempts: number;
  reason: string;
}): Promise<DataResult<boolean>> {
  return markOwnedRow(input.id, input.workerId, {
    status: "pending",
    scheduled_at: input.scheduledAtIso,
    last_error: input.reason,
    locked_at: null,
    locked_by: null,
    send_started_at: null,
    attempts: Math.max(0, input.attempts - 1),
  });
}

/**
 * Dead letter: no further automatic attempt. Terminal, so a supplied
 * payload is written back scrubbed (see markOutboxSent).
 */
export async function markOutboxFailed(input: {
  id: string;
  workerId: string;
  error: string;
  payload?: Record<string, unknown>;
}): Promise<DataResult<boolean>> {
  return markOwnedRow(input.id, input.workerId, {
    status: "failed",
    last_error: input.error,
    locked_at: null,
    locked_by: null,
    ...(input.payload === undefined
      ? {}
      : { payload: scrubOutboxPayload(input.payload) }),
  });
}

/**
 * Owner-visible skip (cancelled booking, missing consent, disabled rule...).
 * Terminal, so a supplied payload is written back scrubbed.
 */
export async function markOutboxSkipped(input: {
  id: string;
  workerId: string;
  reason: string;
  payload?: Record<string, unknown>;
}): Promise<DataResult<boolean>> {
  return markOwnedRow(input.id, input.workerId, {
    status: "skipped",
    last_error: input.reason,
    locked_at: null,
    locked_by: null,
    ...(input.payload === undefined
      ? {}
      : { payload: scrubOutboxPayload(input.payload) }),
  });
}

/** Expired lease with no send started: safe to retry. */
export async function requeueStaleOutboxLease(input: {
  id: string;
  lockedBy: string;
  error: string;
}): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .update({
        status: "pending",
        last_error: input.error,
        locked_at: null,
        locked_by: null,
        send_started_at: null,
      })
      .eq("id", input.id)
      .eq("status", "processing")
      .eq("locked_by", input.lockedBy)
      .is("send_started_at", null)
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
 * Dead-letters an expired lease. `sendStarted` decides the guard: a lease that
 * already started a send is matched with `send_started_at not null` (unknown
 * outcome, never resent, the marker is kept as evidence), an exhausted lease
 * that never sent with `send_started_at is null`.
 */
export async function failStaleOutboxLease(input: {
  id: string;
  lockedBy: string;
  error: string;
  sendStarted: boolean;
  /** The lease's payload; written back scrubbed because `failed` is terminal. */
  payload?: Record<string, unknown>;
}): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const owned = admin
      .from("notification_outbox")
      .update({
        status: "failed",
        last_error: input.error,
        locked_at: null,
        locked_by: null,
        ...(input.payload === undefined
          ? {}
          : { payload: scrubOutboxPayload(input.payload) }),
      })
      .eq("id", input.id)
      .eq("status", "processing")
      .eq("locked_by", input.lockedBy);

    const { data, error } = await (input.sendStarted
      ? owned.not("send_started_at", "is", null)
      : owned.is("send_started_at", null)
    ).select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

async function markOwnedRow(
  id: string,
  workerId: string,
  values: Record<string, unknown>,
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .update(values)
      .eq("id", id)
      .eq("status", "processing")
      .eq("locked_by", workerId)
      .select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

export interface DeliveryEventInput {
  outboxId: string;
  eventType: string;
  status: string;
  occurredAtIso: string;
  providerMessageId?: string | null;
  error?: string | null;
  payload?: Record<string, unknown>;
}

/** Appends one row to the delivery log the owner reads in the dashboard. */
export async function insertOutboxDeliveryEvent(
  input: DeliveryEventInput,
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { error } = await admin.from("delivery_events").insert({
      outbox_id: input.outboxId,
      event_type: input.eventType,
      status: input.status,
      occurred_at: input.occurredAtIso,
      provider_message_id: input.providerMessageId ?? null,
      error: input.error ?? null,
      payload: input.payload ?? {},
    });

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

export interface OutboxTemplate {
  id: string;
  code: string;
  name: string;
  channel: string;
  language: string;
  body: string;
  /** Ordered placeholder names for provider body parameters. */
  variables: string[];
  providerTemplateName: string | null;
  isActive: boolean;
}

/** The template body needed to render a message (unlike the enqueue lookup). */
export async function findOutboxTemplate(id: string): Promise<DataResult<OutboxTemplate | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("message_templates")
      .select(
        "id, code, name, channel, language, body, variables, provider_template_name, is_active",
      )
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
      code: string;
      name: string;
      channel: string;
      language: string;
      body: string;
      variables: unknown;
      provider_template_name: string | null;
      is_active: boolean;
    };

    return ok({
      id: row.id,
      code: row.code,
      name: row.name,
      channel: row.channel,
      language: row.language,
      body: row.body,
      variables: Array.isArray(row.variables)
        ? row.variables.filter((entry): entry is string => typeof entry === "string")
        : [],
      providerTemplateName: row.provider_template_name,
      isActive: row.is_active,
    });
  } catch {
    return FAILED;
  }
}

export interface OutboxAppointment {
  id: string;
  status: string;
  startsAt: string;
}

/** The appointment a message is about, for the just-before-send status check. */
export async function findOutboxAppointment(
  id: string,
): Promise<DataResult<OutboxAppointment | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("appointments")
      .select("id, status, starts_at")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as { id: string; status: string; starts_at: string };

    return ok({ id: row.id, status: row.status, startsAt: row.starts_at });
  } catch {
    return FAILED;
  }
}

/** `sent_at` of the customer's marketing sends since an instant (cap check). */
export async function listMarketingSentAt(
  customerId: string,
  sinceIso: string,
): Promise<DataResult<string[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .select("sent_at")
      .eq("customer_id", customerId)
      .eq("message_kind", "marketing")
      .not("sent_at", "is", null)
      .gte("sent_at", sinceIso)
      .order("sent_at", { ascending: false });

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as { sent_at: string | null }[])
        .map((row) => row.sent_at)
        .filter((value): value is string => value !== null),
    );
  } catch {
    return FAILED;
  }
}
