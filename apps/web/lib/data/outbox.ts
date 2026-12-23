import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Automation lookup and outbox persistence (Phase 4 T3).
 *
 * The payment webhook only *enqueues* messages; Phase 5's worker sends them.
 * A row carries what the worker needs (rule template, recipient, payload) and
 * a deterministic `dedupe_key`, so a duplicate or replayed webhook can never
 * enqueue the same message twice (docs/SPEC.md §2 rule 5, §8).
 *
 * Missing rules or templates are not errors: the row is still queued with a
 * null `template_id`, and the worker decides later (the owner may not have
 * created the template yet).
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export type MessageChannel = "whatsapp" | "sms" | "email";

export interface AutomationRuleRecord {
  id: string;
  code: string;
  name: string;
  triggerEvent: string;
  channel: MessageChannel | null;
  templateId: string | null;
  /** Minutes relative to the start (negative = before); null when not timed. */
  timingOffsetMinutes: number | null;
  isEnabled: boolean;
}

const RULE_COLUMNS =
  "id, code, name, trigger_event, channel, template_id, timing_offset_minutes, is_enabled";

type AutomationRuleRow = {
  id: string;
  code: string;
  name: string;
  trigger_event: string;
  channel: string | null;
  template_id: string | null;
  timing_offset_minutes: number | null;
  is_enabled: boolean;
};

function mapChannel(value: string | null): MessageChannel | null {
  return value === "whatsapp" || value === "sms" || value === "email" ? value : null;
}

function mapRule(row: AutomationRuleRow): AutomationRuleRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    triggerEvent: row.trigger_event,
    channel: mapChannel(row.channel),
    templateId: row.template_id,
    timingOffsetMinutes: row.timing_offset_minutes,
    isEnabled: row.is_enabled,
  };
}

/** One automation rule by its stable code (for example `a12_payment_receipt`). */
export async function findAutomationRuleByCode(
  code: string,
): Promise<DataResult<AutomationRuleRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("automation_rules")
      .select(RULE_COLUMNS)
      .eq("code", code)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapRule(data as AutomationRuleRow) : null);
  } catch {
    return FAILED;
  }
}

export interface MessageTemplateRecord {
  id: string;
  code: string;
  name: string;
  channel: MessageChannel;
  isActive: boolean;
}

const TEMPLATE_COLUMNS = "id, code, name, channel, is_active";

type MessageTemplateRow = {
  id: string;
  code: string;
  name: string;
  channel: string;
  is_active: boolean;
};

/** One message template by id, or null when the rule has none. */
export async function findMessageTemplateById(
  id: string,
): Promise<DataResult<MessageTemplateRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("message_templates")
      .select(TEMPLATE_COLUMNS)
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (!data) {
      return ok(null);
    }

    const row = data as MessageTemplateRow;

    return ok({
      id: row.id,
      code: row.code,
      name: row.name,
      channel: mapChannel(row.channel) ?? "whatsapp",
      isActive: row.is_active,
    });
  } catch {
    return FAILED;
  }
}

/** Pure payload scrubbing lives with the other automation rules; re-exported here for data-layer callers. */
export { scrubOutboxPayload } from "@/lib/automation/payload-scrub";

export interface EnqueueNotificationInput {
  dedupeKey: string;
  customerId?: string | null;
  appointmentId?: string | null;
  templateId?: string | null;
  channel: MessageChannel;
  recipient: string;
  payload: Record<string, unknown>;
  /** ISO instant; the worker only sends at or after it. */
  scheduledAt: string;
  /**
   * Utility (booking/service) by default. Marketing rows need the separate
   * marketing opt-in, quiet hours and the monthly cap (worker policy).
   */
  messageKind?: "utility" | "marketing";
}

/**
 * Inserts one outbox row. A duplicate `dedupe_key` returns the existing row
 * with `inserted: false` - the idempotent path for retried webhooks.
 */
export async function enqueueNotification(
  input: EnqueueNotificationInput,
): Promise<DataResult<{ id: string; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("notification_outbox")
      .insert({
        dedupe_key: input.dedupeKey,
        customer_id: input.customerId ?? null,
        appointment_id: input.appointmentId ?? null,
        template_id: input.templateId ?? null,
        channel: input.channel,
        recipient: input.recipient,
        payload: input.payload,
        scheduled_at: input.scheduledAt,
        message_kind: input.messageKind ?? "utility",
      })
      .select("id")
      .single();

    if (!error) {
      return ok({ id: (data as { id: string }).id, inserted: true });
    }

    if (error.code === "23505") {
      const existing = await admin
        .from("notification_outbox")
        .select("id")
        .eq("dedupe_key", input.dedupeKey)
        .maybeSingle();

      if (existing.error) {
        return FAILED;
      }

      if (existing.data) {
        return ok({ id: (existing.data as { id: string }).id, inserted: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}
