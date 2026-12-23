import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * System health reads for A26 (Phase 7 T4, docs/SPEC.md §7 A26).
 *
 * Two sources are real today:
 *
 * - dead-lettered `notification_outbox` rows (`status = 'failed'`), the terminal
 *   state of the worker after its retry budget, an unknown send outcome or a
 *   missing rule/template;
 * - failed `webhook_events` rows (`status = 'failed'`), a provider webhook that
 *   could not be processed.
 *
 * Backups have no job or status table yet (Phase 8 owns production backups), so
 * there is nothing to read: the result says `not_implemented` instead of
 * showing a fake green check.
 *
 * The scan reads with the service role; the dashboard reads with the signed-in
 * owner's session, where RLS already limits the rows to the owner.
 */

export const SYSTEM_HEALTH_LOOKBACK_HOURS = 48;

export interface OutboxFailureRecord {
  id: string;
  dedupeKey: string;
  lastError: string | null;
  /** The failure time (the row's last update). */
  failedAt: string;
}

export interface WebhookFailureRecord {
  id: string;
  provider: string;
  eventType: string | null;
  error: string | null;
  receivedAt: string;
}

export interface SystemHealthRows {
  outbox: OutboxFailureRecord[];
  webhooks: WebhookFailureRecord[];
}

export interface SystemHealth extends SystemHealthRows {
  /** No backup job exists yet: never claim a backup is healthy. */
  backupChecks: "not_implemented";
  readAt: string;
}

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

type OutboxRow = {
  id: string;
  dedupe_key: string;
  last_error: string | null;
  updated_at: string;
};

type WebhookRow = {
  id: string;
  provider: string;
  event_type: string | null;
  error: string | null;
  received_at: string;
};

function sinceIso(now: Date, hours = SYSTEM_HEALTH_LOOKBACK_HOURS): string {
  return new Date(now.getTime() - hours * 3_600_000).toISOString();
}

async function readHealth(
  client: SupabaseClient,
  now: Date,
  limit: number,
  hours: number,
): Promise<SystemHealthRows | null> {
  try {
    const [outbox, webhooks] = await Promise.all([
      client
        .from("notification_outbox")
        .select("id, dedupe_key, last_error, updated_at")
        .eq("status", "failed")
        .gte("updated_at", sinceIso(now, hours))
        .order("updated_at", { ascending: false })
        .limit(limit),
      client
        .from("webhook_events")
        .select("id, provider, event_type, error, received_at")
        .eq("status", "failed")
        .gte("received_at", sinceIso(now, hours))
        .order("received_at", { ascending: false })
        .limit(limit),
    ]);

    if (outbox.error || webhooks.error) {
      return null;
    }

    return {
      outbox: ((outbox.data ?? []) as OutboxRow[]).map((row) => ({
        id: row.id,
        dedupeKey: row.dedupe_key,
        lastError: row.last_error,
        failedAt: row.updated_at,
      })),
      webhooks: ((webhooks.data ?? []) as WebhookRow[]).map((row) => ({
        id: row.id,
        provider: row.provider,
        eventType: row.event_type,
        error: row.error,
        receivedAt: row.received_at,
      })),
    };
  } catch {
    return null;
  }
}

/** The dashboard view: the signed-in owner's session (RLS owner select). */
export async function loadSystemHealthForAdmin(
  now: Date,
  limit = 10,
): Promise<SystemHealth | null> {
  const client = await createSupabaseAuthServerClient();

  if (!client) {
    return null;
  }

  const rows = await readHealth(client, now, limit, SYSTEM_HEALTH_LOOKBACK_HOURS);

  return rows === null
    ? null
    : { ...rows, backupChecks: "not_implemented", readAt: now.toISOString() };
}

/**
 * The A26 scan view: service role. The scan decides the lookback (it groups
 * failures by hour anyway); the dashboard keeps the 48 h card window.
 */
export async function loadSystemHealthForScan(
  now: Date,
  limit = 100,
  hours = SYSTEM_HEALTH_LOOKBACK_HOURS,
): Promise<DataResult<SystemHealthRows>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return { status: "error" };
  }

  const rows = await readHealth(admin, now, limit, hours);

  return rows === null ? { status: "error" } : { status: "ok", data: rows };
}
