/**
 * Delivery log reads for the owner dashboard (Phase 5 T2).
 *
 * `delivery_events` is the append-only trail the worker writes for every
 * attempt: sent, failed, unknown outcome, skipped, fallback. The owner-facing
 * Automations screen (Phase 6) reads it through this helper; there is no UI
 * yet.
 *
 * The stored payload deliberately carries no message body and no recipient:
 * only the dedupe key, channel, attempt numbers, retry time and provider error
 * codes. This mapper exposes just those fields.
 */

import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export const DELIVERY_EVENT_DEFAULT_LIMIT = 50;
export const DELIVERY_EVENT_MAX_LIMIT = 100;

export interface DeliveryEventRecord {
  id: string;
  outboxId: string | null;
  eventType: string;
  status: string;
  channel: string | null;
  /** The outbox attempt number this event belongs to. */
  attempt: number | null;
  providerMessageId: string | null;
  /** Our typed notifier failure code or the provider's own code. */
  errorCode: string | null;
  error: string | null;
  occurredAt: string;
}

type DeliveryEventRow = {
  id: string;
  outbox_id: string | null;
  event_type: string;
  status: string;
  provider_message_id: string | null;
  error: string | null;
  occurred_at: string;
  payload: unknown;
};

const DELIVERY_COLUMNS =
  "id, outbox_id, event_type, status, provider_message_id, error, occurred_at, payload";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapEvent(row: DeliveryEventRow): DeliveryEventRecord {
  const payload = asRecord(row.payload);
  const channel = typeof payload.channel === "string" ? payload.channel : null;
  const attempt = typeof payload.attempts === "number" ? payload.attempts : null;
  const failure = typeof payload.notifierCode === "string" ? payload.notifierCode : null;
  const providerCode = typeof payload.providerCode === "string" ? payload.providerCode : null;

  return {
    id: row.id,
    outboxId: row.outbox_id,
    eventType: row.event_type,
    status: row.status,
    channel,
    attempt,
    providerMessageId: row.provider_message_id,
    errorCode: failure ?? providerCode,
    error: row.error,
    occurredAt: row.occurred_at,
  };
}

export interface ListDeliveryEventsInput {
  /** Only events of one outbox message. */
  outboxId?: string;
  /** Only events older than this ISO instant (paging). */
  before?: string;
  limit?: number;
}

/** Newest first, capped at 100 rows per read. */
export async function listDeliveryEvents(
  input: ListDeliveryEventsInput = {},
): Promise<DataResult<DeliveryEventRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const limit = Math.min(
    Math.max(Math.floor(input.limit ?? DELIVERY_EVENT_DEFAULT_LIMIT), 1),
    DELIVERY_EVENT_MAX_LIMIT,
  );

  try {
    const base = admin.from("delivery_events").select(DELIVERY_COLUMNS);
    const byOutbox = input.outboxId === undefined ? base : base.eq("outbox_id", input.outboxId);
    const windowed =
      input.before === undefined ? byOutbox : byOutbox.lt("occurred_at", input.before);

    const { data, error } = await windowed.order("occurred_at", { ascending: false }).limit(limit);

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as DeliveryEventRow[]).map(mapEvent));
  } catch {
    return FAILED;
  }
}

export interface ProviderStatusInput {
  /**
   * Unique id for this status update, for example
   * `<provider message id>:<status>`. The `provider_event_id` unique column
   * makes a retried webhook a no-op.
   */
  providerEventId: string;
  /** The provider message id (`wamid...`) the status belongs to. */
  providerMessageId: string;
  /** sent, delivered, read or failed. */
  status: string;
  occurredAtIso: string;
  /** Provider detail worth keeping (conversation, pricing, error code). No recipient. */
  payload?: Record<string, unknown>;
}

export type ProviderStatusOutcome = "recorded" | "duplicate" | "unmatched";

/**
 * Appends one WhatsApp delivery status to the delivery log (Phase 7 T1).
 *
 * The status webhook identifies the message by its wamid, which the worker
 * stored as `provider_message_id` when it recorded the send. The outbox row is
 * resolved from that id (falling back to an earlier delivery event), and the
 * status is inserted under its own `provider_event_id` so a repeated
 * delivered/read webhook is recorded once. An id that matches nothing (for
 * example a message sent outside BladeBook) is reported as unmatched and not
 * written - the log is a record of our own sends, never a dump of the
 * provider's traffic.
 */
export async function recordProviderStatus(
  input: ProviderStatusInput,
): Promise<DataResult<ProviderStatusOutcome>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const outbox = await admin
      .from("notification_outbox")
      .select("id")
      .eq("provider_message_id", input.providerMessageId)
      .limit(1)
      .maybeSingle();

    if (outbox.error) {
      return FAILED;
    }

    let outboxId = (outbox.data as { id: string } | null)?.id ?? null;

    if (outboxId === null) {
      const earlier = await admin
        .from("delivery_events")
        .select("outbox_id")
        .eq("provider_message_id", input.providerMessageId)
        .not("outbox_id", "is", null)
        .limit(1)
        .maybeSingle();

      if (earlier.error) {
        return FAILED;
      }

      outboxId = (earlier.data as { outbox_id: string | null } | null)?.outbox_id ?? null;
    }

    if (outboxId === null) {
      return ok("unmatched");
    }

    const { error } = await admin.from("delivery_events").insert({
      outbox_id: outboxId,
      provider_event_id: input.providerEventId,
      provider_message_id: input.providerMessageId,
      event_type: "status",
      status: input.status,
      occurred_at: input.occurredAtIso,
      payload: input.payload ?? {},
    });

    if (error) {
      return error.code === "23505" ? ok("duplicate") : FAILED;
    }

    return ok("recorded");
  } catch {
    return FAILED;
  }
}
