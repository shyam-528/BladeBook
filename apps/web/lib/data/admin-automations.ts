import type { SupabaseClient } from "@supabase/supabase-js";

import { maskRecipient, ruleCodeFromDedupeKey, safeErrorCode } from "@/lib/admin/automations";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

import { escapeLikePattern } from "./postgrest-filter";

/**
 * Data layer for the Automations admin area (Phase 6 T5, docs/SPEC.md §10).
 *
 * Every read and write goes through the signed-in staff member's Supabase
 * client, so row-level security is the second line of defence behind the owner
 * check in lib/server/admin-automations.ts: only an owner can read or change
 * automation rules and templates, and only an owner can read the outbox and
 * delivery log (supabase/migrations/20261209090700_rls_policies.sql). The
 * service role is never used here; audit rows are written separately by the
 * service after its role check.
 *
 * Privacy: the delivery log and the failed-message list return a masked
 * recipient, never a raw mobile or email, and never a message body or payload.
 * Rows are mapped to camelCase; timestamps stay ISO strings in UTC.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

/** A write outcome: saved, the row vanished, or any other database failure. */
export type WriteResult<T> =
  { status: "ok"; data: T } | { status: "not_found" } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

// ---------------------------------------------------------------------------
// Rules and templates
// ---------------------------------------------------------------------------

export interface AutomationTemplateRecord {
  id: string;
  code: string;
  name: string;
  channel: string;
  language: string;
  body: string;
  variables: string[];
  providerTemplateName: string | null;
  isActive: boolean;
}

export interface AutomationRuleRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  triggerEvent: string;
  channel: string | null;
  timingOffsetMinutes: number | null;
  isEnabled: boolean;
  template: AutomationTemplateRecord | null;
}

type TemplateEmbed = {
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

type RuleDbRow = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  trigger_event: string;
  channel: string | null;
  timing_offset_minutes: number | null;
  is_enabled: boolean;
  message_templates: TemplateEmbed | TemplateEmbed[] | null;
};

const RULE_COLUMNS =
  "id, code, name, description, trigger_event, channel, timing_offset_minutes, is_enabled, message_templates ( id, code, name, channel, language, body, variables, provider_template_name, is_active )";

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : [];
}

function mapTemplate(row: TemplateEmbed): AutomationTemplateRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    channel: row.channel,
    language: row.language,
    body: row.body,
    variables: stringList(row.variables),
    providerTemplateName: row.provider_template_name,
    isActive: row.is_active,
  };
}

function mapRule(row: RuleDbRow): AutomationRuleRecord {
  const embedded = Array.isArray(row.message_templates)
    ? (row.message_templates[0] ?? null)
    : row.message_templates;

  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    triggerEvent: row.trigger_event,
    channel: row.channel,
    timingOffsetMinutes: row.timing_offset_minutes,
    isEnabled: row.is_enabled,
    template: embedded === null ? null : mapTemplate(embedded),
  };
}

/** Every rule, enabled or not, with its linked template (owner RLS). */
export async function listAutomationRules(): Promise<DataResult<AutomationRuleRecord[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("automation_rules")
      .select(RULE_COLUMNS)
      .order("code", { ascending: true });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as RuleDbRow[]).map(mapRule));
  } catch {
    return FAILED;
  }
}

/** One rule by id (the action re-reads the row; the browser never supplies its contents). */
export async function findAutomationRuleById(
  id: string,
): Promise<DataResult<AutomationRuleRecord | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("automation_rules")
      .select(RULE_COLUMNS)
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data === null ? null : mapRule(data as RuleDbRow));
  } catch {
    return FAILED;
  }
}

export interface RuleToggleRecord {
  id: string;
  code: string;
  isEnabled: boolean;
}

type RuleToggleDbRow = { id: string; code: string; is_enabled: boolean };

/** The owner's on/off switch, through the session client (owner RLS). */
export async function updateAutomationRuleEnabled(
  id: string,
  isEnabled: boolean,
): Promise<WriteResult<RuleToggleRecord>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("automation_rules")
      .update({ is_enabled: isEnabled })
      .eq("id", id)
      .select("id, code, is_enabled");

    if (error) {
      return { status: "error" };
    }

    const row = ((data ?? []) as RuleToggleDbRow[])[0];

    return row === undefined
      ? { status: "not_found" }
      : { status: "ok", data: { id: row.id, code: row.code, isEnabled: row.is_enabled } };
  } catch {
    return { status: "error" };
  }
}

export interface RuleTimingRecord {
  id: string;
  code: string;
  timingOffsetMinutes: number | null;
}

type RuleTimingDbRow = { id: string; code: string; timing_offset_minutes: number | null };

/** The owner's editable timing offset, through the session client. */
export async function updateAutomationRuleTiming(
  id: string,
  timingOffsetMinutes: number,
): Promise<WriteResult<RuleTimingRecord>> {
  const client = await staffClient();

  if (!client) {
    return { status: "error" };
  }

  try {
    const { data, error } = await client
      .from("automation_rules")
      .update({ timing_offset_minutes: timingOffsetMinutes })
      .eq("id", id)
      .select("id, code, timing_offset_minutes");

    if (error) {
      return { status: "error" };
    }

    const row = ((data ?? []) as RuleTimingDbRow[])[0];

    return row === undefined
      ? { status: "not_found" }
      : {
          status: "ok",
          data: { id: row.id, code: row.code, timingOffsetMinutes: row.timing_offset_minutes },
        };
  } catch {
    return { status: "error" };
  }
}

// ---------------------------------------------------------------------------
// The signed-in staff member's own contact (test send)
// ---------------------------------------------------------------------------

export interface StaffSelfContactRecord {
  id: string;
  displayName: string;
  mobile: string | null;
  email: string | null;
}

/**
 * Contact details of one staff row, read as that staff member (self policy) or
 * as the owner (owner policy). Only the signed-in staff member's own row is
 * ever requested - a test send never looks at a customer.
 */
export async function findStaffContactSelf(
  staffId: string,
): Promise<DataResult<StaffSelfContactRecord | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("staff")
      .select("id, display_name, mobile, email")
      .eq("id", staffId)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    if (data === null) {
      return ok(null);
    }

    const row = data as {
      id: string;
      display_name: string;
      mobile: string | null;
      email: string | null;
    };

    return ok({
      id: row.id,
      displayName: row.display_name,
      mobile: row.mobile,
      email: row.email,
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Delivery and failure log
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function embeddedOutbox(value: OutboxEmbed | OutboxEmbed[] | null): OutboxEmbed | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

type OutboxEmbed = {
  dedupe_key: string;
  recipient: string;
  channel: string;
  status: string;
  attempts: number;
  max_attempts: number;
};

export interface DeliveryLogQuery {
  /** Rule code prefix, or null for every rule. */
  ruleCode: string | null;
  /** Delivery-event status, or null for every status. */
  status: string | null;
  /** Inclusive UTC start. */
  fromIso: string | null;
  /** Exclusive UTC end. */
  toIso: string | null;
  limit: number;
}

export interface DeliveryLogRecord {
  id: string;
  ruleCode: string | null;
  channel: string | null;
  status: string;
  /** Typed notifier failure code or the provider's own code. */
  errorCode: string | null;
  /** Masked; the raw recipient never leaves this module. */
  recipientMasked: string | null;
  attempt: number | null;
  occurredAt: string;
}

type DeliveryDbRow = {
  id: string;
  event_type: string;
  status: string;
  error: string | null;
  occurred_at: string;
  payload: unknown;
  notification_outbox: OutboxEmbed | OutboxEmbed[] | null;
};

/** Recent delivery events, newest first, with rule/status/date filters. */
export async function listAdminDeliveryEvents(
  query: DeliveryLogQuery,
): Promise<DataResult<DeliveryLogRecord[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    let request = client
      .from("delivery_events")
      .select(
        "id, event_type, status, error, occurred_at, payload, notification_outbox!inner ( dedupe_key, recipient, channel, status, attempts, max_attempts )",
      );

    if (query.ruleCode !== null) {
      request = request.like(
        "notification_outbox.dedupe_key",
        `${escapeLikePattern(query.ruleCode)}:%`,
      );
    }

    if (query.status !== null) {
      request = request.eq("status", query.status);
    }

    if (query.fromIso !== null) {
      request = request.gte("occurred_at", query.fromIso);
    }

    if (query.toIso !== null) {
      request = request.lt("occurred_at", query.toIso);
    }

    const { data, error } = await request
      .order("occurred_at", { ascending: false })
      .limit(query.limit);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as DeliveryDbRow[]).map((row) => {
        const payload = asRecord(row.payload);
        const outbox = embeddedOutbox(row.notification_outbox);
        const attempt = typeof payload.attempts === "number" ? payload.attempts : null;
        const notifierCode = typeof payload.notifierCode === "string" ? payload.notifierCode : null;
        const providerCode = typeof payload.providerCode === "string" ? payload.providerCode : null;

        return {
          id: row.id,
          ruleCode: outbox === null ? null : ruleCodeFromDedupeKey(outbox.dedupe_key),
          channel:
            typeof payload.channel === "string" ? payload.channel : (outbox?.channel ?? null),
          status: row.status,
          errorCode: notifierCode ?? providerCode,
          recipientMasked: outbox === null ? null : maskRecipient(outbox.recipient),
          attempt,
          occurredAt: row.occurred_at,
        };
      }),
    );
  } catch {
    return FAILED;
  }
}

export interface LatestDeliveryEventRecord {
  status: string;
  eventType: string;
  errorCode: string | null;
  channel: string | null;
  occurredAt: string;
}

/** The newest delivery event of one rule (for "last activity" on the rule list). */
export async function findLatestDeliveryEventForRule(
  ruleCode: string,
): Promise<DataResult<LatestDeliveryEventRecord | null>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("delivery_events")
      .select(
        "id, event_type, status, error, occurred_at, payload, notification_outbox!inner ( dedupe_key, channel, recipient, status, attempts, max_attempts )",
      )
      .like("notification_outbox.dedupe_key", `${escapeLikePattern(ruleCode)}:%`)
      .order("occurred_at", { ascending: false })
      .limit(1);

    if (error) {
      return FAILED;
    }

    const row = ((data ?? []) as DeliveryDbRow[])[0];

    if (row === undefined) {
      return ok(null);
    }

    const payload = asRecord(row.payload);
    const outbox = embeddedOutbox(row.notification_outbox);
    const notifierCode = typeof payload.notifierCode === "string" ? payload.notifierCode : null;
    const providerCode = typeof payload.providerCode === "string" ? payload.providerCode : null;

    return ok({
      status: row.status,
      eventType: row.event_type,
      errorCode: notifierCode ?? providerCode,
      channel: typeof payload.channel === "string" ? payload.channel : (outbox?.channel ?? null),
      occurredAt: row.occurred_at,
    });
  } catch {
    return FAILED;
  }
}

export interface FailedMessageQuery {
  ruleCode: string | null;
  fromIso: string | null;
  toIso: string | null;
  limit: number;
}

export interface FailedMessageRecord {
  id: string;
  ruleCode: string | null;
  channel: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  /** True when the attempt budget is spent (a dead letter). */
  deadLettered: boolean;
  /** Only the short code-like first token of the stored error, never full text. */
  lastErrorCode: string | null;
  /** Masked; the raw recipient never leaves this module. */
  recipientMasked: string;
  updatedAt: string;
}

type FailedOutboxRow = {
  id: string;
  dedupe_key: string;
  channel: string;
  recipient: string;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  updated_at: string;
};

/** Dead-lettered/failed outbox rows, newest first, with rule/date filters. */
export async function listFailedOutboxMessages(
  query: FailedMessageQuery,
): Promise<DataResult<FailedMessageRecord[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    let request = client
      .from("notification_outbox")
      .select(
        "id, dedupe_key, channel, recipient, status, attempts, max_attempts, last_error, updated_at",
      )
      .eq("status", "failed");

    if (query.ruleCode !== null) {
      request = request.like("dedupe_key", `${escapeLikePattern(query.ruleCode)}:%`);
    }

    if (query.fromIso !== null) {
      request = request.gte("updated_at", query.fromIso);
    }

    if (query.toIso !== null) {
      request = request.lt("updated_at", query.toIso);
    }

    const { data, error } = await request
      .order("updated_at", { ascending: false })
      .limit(query.limit);

    if (error) {
      return FAILED;
    }

    return ok(
      ((data ?? []) as FailedOutboxRow[]).map((row) => ({
        id: row.id,
        ruleCode: ruleCodeFromDedupeKey(row.dedupe_key),
        channel: row.channel,
        status: row.status,
        attempts: row.attempts,
        maxAttempts: row.max_attempts,
        deadLettered: row.attempts >= row.max_attempts,
        lastErrorCode: safeErrorCode(row.last_error),
        recipientMasked: maskRecipient(row.recipient),
        updatedAt: row.updated_at,
      })),
    );
  } catch {
    return FAILED;
  }
}
