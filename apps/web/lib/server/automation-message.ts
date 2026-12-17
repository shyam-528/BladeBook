import { getBookingSettings } from "@/lib/data/booking";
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

export interface RuleMessage {
  /** Null when no template row exists yet; the worker dead-letters it visibly. */
  templateId: string | null;
  channel: MessageChannel;
}

/** The rule's channel/template, falling back to the active template by code. */
export async function resolveRuleMessage(
  ruleCode: string,
  templateCode: string,
): Promise<DataResult<RuleMessage>> {
  const rule = await findAutomationRuleByCode(ruleCode);

  if (rule.status === "error") {
    return FAILED;
  }

  let templateId = rule.data?.templateId ?? null;
  const channel: MessageChannel = rule.data?.channel ?? "whatsapp";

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
