import { getBookingSettings, insertAuditLog } from "@/lib/data/booking";
import { findAutomationRuleByCode, type MessageChannel } from "@/lib/data/outbox";
import { findActiveTemplate } from "@/lib/data/templates";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { DEFAULT_TIME_ZONE } from "@/lib/domain/slots";

/**
 * Shared plumbing for the automation message services (Phase 5 T3/T4).
 *
 * Every automation message is only *enqueued* here; the outbox worker sends it
 * (lib/server/outbox-worker.ts). These helpers resolve a rule's template and
 * channel, read the shop zone and format instants for message text - the same
 * decisions the booking, queue and operations services all need.
 *
 * Best-effort by design: a message that cannot be queued must never fail the
 * business action that caused it. Callers catch and report an outcome.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

export function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

export const FAILED = { status: "error" } as const;

/** What happened to one enqueue request. */
export type AutomationEnqueueOutcome = "enqueued" | "duplicate" | "skipped" | "failed";

export interface AutomationEnqueueFailure {
  entityTable: string;
  entityId: string;
  appointmentId?: string | null;
  paymentId?: string | null;
  customerId?: string | null;
  ruleCode: string;
  dedupeKey?: string | null;
  /** Which side of a notice failed ("customer", "barber", "desk", ...). */
  recipientKind?: string;
  errorCode: string;
}

/**
 * Records a failed automation enqueue in the audit log (best effort).
 *
 * The business action that triggered the message has already succeeded, so
 * this never throws and never turns that success into an error; it exists so
 * a lost message is visible to the owner instead of being silently dropped
 * (the full transactional outbox remains backlog). Only internal
 * identifiers and an error code are written - never a name, mobile, email,
 * recipient address or message body.
 */
export async function recordAutomationEnqueueFailure(
  failure: AutomationEnqueueFailure,
): Promise<void> {
  if (failure.entityId.length === 0) {
    return;
  }

  try {
    await insertAuditLog({
      action: "automation.enqueue_failed",
      entityTable: failure.entityTable,
      entityId: failure.entityId,
      actorRole: "system",
      after: {
        ...(failure.appointmentId ? { appointmentId: failure.appointmentId } : {}),
        ...(failure.paymentId ? { paymentId: failure.paymentId } : {}),
        ...(failure.customerId ? { customerId: failure.customerId } : {}),
        ruleCode: failure.ruleCode,
        ...(failure.dedupeKey ? { dedupeKey: failure.dedupeKey } : {}),
        ...(failure.recipientKind ? { recipientKind: failure.recipientKind } : {}),
        errorCode: failure.errorCode,
        retryable: true,
      },
    });
  } catch {
    // The audit row is the record of the failure; failing to write it must
    // not fail the business action either.
  }
}

export interface RuleMessage {
  /** Null when no template row exists yet; the worker dead-letters it visibly. */
  templateId: string | null;
  channel: MessageChannel;
}

/**
 * The rule's channel/template, falling back to the active template by code.
 *
 * Fail closed on a missing rule row: without the owner's rule there is no
 * on/off switch, timing or configured channel to honour, so guessing the
 * channel/template from the code alone would send a message the owner never
 * configured. This matches the scans, which treat a missing rule as
 * disabled/not configured. A rule that exists but is switched off still
 * resolves here: the enqueue side may queue the row and the worker applies
 * the switch just before sending.
 */
export async function resolveRuleMessage(
  ruleCode: string,
  templateCode: string,
): Promise<DataResult<RuleMessage>> {
  const rule = await findAutomationRuleByCode(ruleCode);

  if (rule.status === "error" || rule.data === null) {
    return FAILED;
  }

  let templateId = rule.data.templateId ?? null;
  const channel: MessageChannel = rule.data.channel ?? "whatsapp";

  if (templateId === null) {
    const template = await findActiveTemplate({ code: templateCode });

    if (template.status === "error") {
      return FAILED;
    }

    templateId = template.data?.id ?? null;
  }

  return ok({ templateId, channel });
}

/** The shop zone from settings, falling back to the product default. */
export async function shopTimeZone(): Promise<string> {
  const settings = await getBookingSettings();

  return settings.status === "ok" ? settings.data.timeZone : DEFAULT_TIME_ZONE;
}

/** "Wed 10 Dec at 10:30 AM" in the shop zone. */
export function formatInstant(instant: string, timeZone: string): string {
  const date = formatDateInZone(instant, timeZone);
  const time = formatTimeInZone(instant, timeZone);

  return date.length > 0 && time.length > 0 ? `${date} at ${time}` : instant;
}
