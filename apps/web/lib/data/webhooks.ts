import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Provider webhook persistence (Phase 4 T3).
 *
 * Server-only: webhook rows are written with the service-role client. Only a
 * signature-verified delivery is ever stored, and the payload is the parsed
 * provider body (never a credential: Razorpay webhooks carry ids, amounts,
 * statuses and the customer's contact details, no card or UPI secrets).
 *
 * `(provider, event_id)` is unique, so the insert is the de-duplication guard:
 * a repeated delivery returns the row the first one wrote with
 * `inserted: false` instead of a second event.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export type WebhookProvider = "razorpay" | "whatsapp";
export type WebhookEventStatus = "received" | "processed" | "failed" | "ignored";

export interface WebhookEventRecord {
  id: string;
  provider: WebhookProvider;
  eventId: string;
  eventType: string | null;
  payload: Record<string, unknown>;
  signatureVerified: boolean;
  status: WebhookEventStatus;
  processedAt: string | null;
  error: string | null;
  receivedAt: string;
}

const WEBHOOK_COLUMNS =
  "id, provider, event_id, event_type, payload, signature_verified, status, processed_at, error, received_at";

type WebhookEventRow = {
  id: string;
  provider: string;
  event_id: string;
  event_type: string | null;
  payload: Record<string, unknown> | null;
  signature_verified: boolean;
  status: string;
  processed_at: string | null;
  error: string | null;
  received_at: string;
};

function mapStatus(value: string): WebhookEventStatus {
  return value === "processed" || value === "failed" || value === "ignored" ? value : "received";
}

function mapEvent(row: WebhookEventRow): WebhookEventRecord {
  return {
    id: row.id,
    provider: row.provider === "whatsapp" ? "whatsapp" : "razorpay",
    eventId: row.event_id,
    eventType: row.event_type,
    payload: row.payload ?? {},
    signatureVerified: row.signature_verified,
    status: mapStatus(row.status),
    processedAt: row.processed_at,
    error: row.error,
    receivedAt: row.received_at,
  };
}

export interface InsertWebhookEventInput {
  provider: WebhookProvider;
  eventId: string;
  eventType: string | null;
  payload: Record<string, unknown>;
  signatureVerified: boolean;
}

/**
 * Records one verified delivery. A duplicate `(provider, event_id)` returns the
 * existing row with `inserted: false`, so the caller can skip or retry it.
 */
export async function insertWebhookEvent(
  input: InsertWebhookEventInput,
): Promise<DataResult<{ event: WebhookEventRecord; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("webhook_events")
      .insert({
        provider: input.provider,
        event_id: input.eventId,
        event_type: input.eventType,
        payload: input.payload,
        signature_verified: input.signatureVerified,
      })
      .select(WEBHOOK_COLUMNS)
      .single();

    if (!error) {
      return ok({ event: mapEvent(data as WebhookEventRow), inserted: true });
    }

    if (error.code === "23505") {
      const existing = await admin
        .from("webhook_events")
        .select(WEBHOOK_COLUMNS)
        .eq("provider", input.provider)
        .eq("event_id", input.eventId)
        .maybeSingle();

      if (existing.error) {
        return FAILED;
      }

      if (existing.data) {
        return ok({ event: mapEvent(existing.data as WebhookEventRow), inserted: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** Moves an event to processed/ignored/failed and records why. */
export async function updateWebhookEventStatus(
  id: string,
  input: { status: WebhookEventStatus; error?: string | null; processedAt?: string | null },
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const update: Record<string, unknown> = { status: input.status };

    if (input.error !== undefined) update.error = input.error;
    if (input.processedAt !== undefined) update.processed_at = input.processedAt;

    const { error } = await admin.from("webhook_events").update(update).eq("id", id);

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}
