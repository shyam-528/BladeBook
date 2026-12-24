import { randomUUID } from "node:crypto";
import { messageAudience, routeMessageChannel } from "@/lib/automation/channels";
import { decideMessagePolicy, nextAllowedTime, type MessageKind } from "@/lib/automation/consent";
import { ruleCodeFromDedupeKey } from "@/lib/automation/keys";
import { scrubOutboxPayload } from "@/lib/automation/payload-scrub";
import { nextAttemptAt } from "@/lib/automation/retry";
import { renderTemplate } from "@/lib/automation/templates";
import { findCustomerById, getBookingSettings } from "@/lib/data/booking";
import { listConsents } from "@/lib/data/customer";
import { findAutomationRuleByCode } from "@/lib/data/outbox";
import {
  claimOutboxBatch,
  deferOutboxRow,
  failStaleOutboxLease,
  findOutboxAppointment,
  findOutboxTemplate,
  insertOutboxDeliveryEvent,
  listMarketingSentAt,
  listStaleOutboxLeases,
  markOutboxFailed,
  markOutboxRetry,
  markOutboxSendStarted,
  markOutboxSent,
  markOutboxSkipped,
  requeueStaleOutboxLease,
  reserveMarketingSend,
  type ClaimedOutboxRow,
  type OutboxAppointment,
} from "@/lib/data/outbox-worker";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { DEFAULT_TIME_ZONE } from "@/lib/domain/slots";
import {
  type NotificationChannel,
  type Notifier,
  type NotifierSendResult,
} from "@/lib/integrations/notifier";
import { selectNotifier } from "@/lib/integrations/notifier-factory";
import { formatPaise } from "@/lib/money";

/**
 * Outbox worker (Phase 5 T1).
 *
 * Drains due `notification_outbox` rows (docs/SPEC.md §8). The scheduler calls
 * POST /api/v1/jobs/run, which runs this once; a run claims a small batch,
 * recovers expired leases and processes each row sequentially.
 *
 * ## Claiming
 *
 * Rows are claimed by the `claim_notification_outbox` SQL function
 * (`FOR UPDATE SKIP LOCKED`), so concurrent runs take disjoint rows. A claim
 * sets `processing`, a lease (`locked_at`/`locked_by`) and increments
 * `attempts`.
 *
 * ## At-most-once send
 *
 * Just before the provider call the worker conditionally sets
 * `send_started_at`; only the worker that still owns the lease can do that.
 * A crash after that marker is never retried: lease recovery dead-letters the
 * row as an unknown outcome, and the dedupe key travels as the provider
 * idempotency key so a real adapter can reconcile it. A crash before the
 * marker is safe to requeue. The full state machine is in the migration
 * `20261216100000_outbox_worker.sql`.
 *
 * ## Just-before-send checks
 *
 * Rule exists and is enabled, template active, appointment not cancelled/expired/no-show
 * (unless the message is a change notice or refund), the appointment not
 * rescheduled since the row was queued, customer exists, consent (booking or
 * marketing), marketing quiet hours and monthly cap. They are re-read after
 * the claim, not trusted from enqueue time. Owner/desk messages (the barber
 * copy of A4, reports) skip the customer and consent checks: they are
 * operational, not customer messages. A consent revoked between this read and
 * the provider call is an accepted, documented race (the next message is
 * blocked).
 *
 * ## Channel routing
 *
 * lib/automation/channels.ts makes the one typed channel decision: WhatsApp by
 * default, email for owner reports with an email recipient, SMS only as an
 * essential fallback with a configured adapter (none exists yet). A message no
 * configured adapter can carry is dead-lettered with a visible reason.
 *
 * ## Retries
 *
 * A definitive failure retries with exponential backoff while
 * `attempts < max_attempts`. `max_attempts` is the total attempt budget and
 * its schema default is 4 - one initial send plus the three retries of
 * docs/SPEC.md §8 (migration `20261218100000_outbox_max_attempts.sql`); a
 * row's explicit value, when a sender set one, is honoured as written. At
 * the budget the row dead-letters. Essential (utility) messages record the
 * SMS fallback state: no SMS adapter exists, so "not configured" is written
 * to the delivery log. An uncertain outcome is never retried.
 *
 * ## Missing rules and retained payloads
 *
 * A row whose automation rule no longer exists (or whose dedupe key carries
 * no rule code) fails closed: dead-lettered with `automation_missing`,
 * never sent. On every terminal transition (sent, dead-letter, skipped -
 * including stale-lease dead-letters) the payload is written back scrubbed,
 * so the raw manage token in A1's `calendar_line` is not retained on a
 * finished row; pending/backoff rows keep it, as the residual-risk note in
 * lib/server/booking-automation.ts explains.
 *
 * The clock is always an input (`now`), so tests use a fake clock.
 */

export const OUTBOX_BATCH_SIZE = 10;
export const OUTBOX_LEASE_SECONDS = 600;
/** Marketing cap lookback; the calendar-month filter is in lib/automation/consent.ts. */
export const MARKETING_LOOKBACK_DAYS = 31;

/** Appointments in these states never get another message. */
const TERMINAL_APPOINTMENT_STATUSES = new Set(["cancelled", "expired", "no_show"]);

/**
 * Messages that are still meaningful after the appointment reached a terminal
 * state: A4 explains the change (for a cancel the appointment is cancelled
 * when the notice goes out) and A13 reports a refund that may follow one.
 * Reminders and confirmations are never in this list.
 */
const POST_TERMINAL_RULE_PREFIXES = ["a4_", "a13_"] as const;

function sendsAfterTerminal(ruleCode: string | null): boolean {
  return (
    ruleCode !== null && POST_TERMINAL_RULE_PREFIXES.some((prefix) => ruleCode.startsWith(prefix))
  );
}

/**
 * True when the row was queued for a different start than the stored one (a
 * reschedule the A4 supersede missed). Instants are compared, not strings:
 * PostgREST returns `+00:00` offsets while payloads store `toISOString()`.
 */
function wasRescheduled(row: ClaimedOutboxRow, appointment: OutboxAppointment): boolean {
  const queued = row.payload.startsAt;

  if (typeof queued !== "string") {
    return false;
  }

  const queuedMs = Date.parse(queued);
  const currentMs = Date.parse(appointment.startsAt);

  return Number.isFinite(queuedMs) && Number.isFinite(currentMs) && queuedMs !== currentMs;
}

const UNKNOWN_OUTCOME =
  "The send started but its outcome is unknown (worker lease expired); it was not resent.";

export interface OutboxRunSummary {
  claimed: number;
  sent: number;
  skipped: number;
  deferred: number;
  retried: number;
  failed: number;
  /** Expired leases returned to pending (no send had started). */
  recovered: number;
}

export interface RunOutboxWorkerInput {
  now: Date;
  /** Defaults to a random id; tests pass a fixed one. */
  workerId?: string;
  batchSize?: number;
  leaseSeconds?: number;
  /** Defaults to the notifier selected for this environment; tests inject one. */
  notifier?: Notifier;
  /** Shop zone for quiet hours and formatting; defaults to the shop setting. */
  timeZone?: string;
}

type RowOutcome = "sent" | "skipped" | "deferred" | "retried" | "failed" | "lost";

interface ProcessInput {
  row: ClaimedOutboxRow;
  workerId: string;
  now: Date;
  nowIso: string;
  notifier: Notifier;
  timeZone: string;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(Math.max(Math.floor(value), min), max);
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "AUTOMATION_UNAVAILABLE",
      "The automation worker is unavailable right now.",
      503,
    ),
  };
}

function messageKind(value: string): MessageKind {
  return value === "marketing" ? "marketing" : "utility";
}

function toChannel(value: string): NotificationChannel {
  return value === "sms" || value === "email" ? value : "whatsapp";
}

/**
 * Values available to a template: the stored payload first, then the values
 * the worker derives from the row itself. A payload key is already the
 * template's variable name (message_templates.variables) - there is no second
 * camelCase vocabulary and no alias map. A value already in the payload
 * always wins over a derived one.
 */
export function buildTemplateVariables(input: {
  payload: Record<string, unknown>;
  customerName: string;
  appointmentStartsAt: string | null;
  timeZone: string;
}): Record<string, unknown> {
  const variables: Record<string, unknown> = { ...input.payload };

  const fill = (name: string, value: unknown) => {
    if (variables[name] === undefined && value !== undefined && value !== null) {
      variables[name] = value;
    }
  };

  fill("customer_name", input.customerName);

  if (input.appointmentStartsAt !== null) {
    fill(
      "appointment_time",
      `${formatDateInZone(input.appointmentStartsAt, input.timeZone)} at ${formatTimeInZone(
        input.appointmentStartsAt,
        input.timeZone,
      )}`,
    );
  }

  const amountPaise = variables["amountPaise"];

  if (typeof amountPaise === "number") {
    fill("amount", formatPaise(amountPaise));
  }

  return variables;
}

async function recordEvent(input: {
  row: ClaimedOutboxRow;
  eventType: string;
  status: string;
  nowIso: string;
  error?: string | null;
  providerMessageId?: string | null;
  /** The actually routed channel; defaults to the row's channel. */
  channel?: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  await insertOutboxDeliveryEvent({
    outboxId: input.row.id,
    eventType: input.eventType,
    status: input.status,
    occurredAtIso: input.nowIso,
    error: input.error ?? null,
    providerMessageId: input.providerMessageId ?? null,
    payload: {
      dedupeKey: input.row.dedupeKey,
      channel: input.channel ?? input.row.channel,
      attempts: input.row.attempts,
      maxAttempts: input.row.maxAttempts,
      ...input.payload,
    },
  });
}

/** A readable failure that is safe to show the owner. */
function reason(prefix: string, detail?: string): string {
  return detail === undefined || detail.length === 0 ? prefix : `${prefix}: ${detail}`;
}

async function skipRow(input: ProcessInput, why: string): Promise<RowOutcome> {
  await recordEvent({
    row: input.row,
    eventType: "skipped",
    status: "skipped",
    nowIso: input.nowIso,
    error: why,
  });
  const marked = await markOutboxSkipped({
    id: input.row.id,
    workerId: input.workerId,
    reason: why,
    // Terminal: do not retain raw-token material on the finished row.
    payload: scrubOutboxPayload(input.row.payload),
  });

  return marked.status === "ok" && marked.data ? "skipped" : "lost";
}

/** No send happened; retry with backoff or dead-letter when the budget is spent. */
async function retryOrFail(input: ProcessInput, why: string): Promise<RowOutcome> {
  if (input.row.attempts < input.row.maxAttempts) {
    const scheduledAt = nextAttemptAt(input.now, input.row.attempts);
    await recordEvent({
      row: input.row,
      eventType: "failed",
      status: "failed",
      nowIso: input.nowIso,
      error: why,
      payload: { retryAt: scheduledAt.toISOString() },
    });
    const marked = await markOutboxRetry({
      id: input.row.id,
      workerId: input.workerId,
      scheduledAtIso: scheduledAt.toISOString(),
      error: why,
    });

    return marked.status === "ok" && marked.data ? "retried" : "lost";
  }

  return deadLetter(input, why);
}

/** Final failure: dead-letter, then record the SMS fallback state. */
async function deadLetter(
  input: ProcessInput,
  why: string,
  details: { channel?: string; payload?: Record<string, unknown> } = {},
): Promise<RowOutcome> {
  await recordEvent({
    row: input.row,
    eventType: "failed",
    status: "failed",
    nowIso: input.nowIso,
    error: why,
    ...(details.channel === undefined ? {} : { channel: details.channel }),
    ...(details.payload === undefined ? {} : { payload: details.payload }),
  });
  await markOutboxFailed({
    id: input.row.id,
    workerId: input.workerId,
    error: why,
    // Terminal: do not retain raw-token material on the finished row.
    payload: scrubOutboxPayload(input.row.payload),
  });
  await recordFallback(input);

  return "failed";
}

/**
 * Essential messages may fall back to SMS, but only with an SMS adapter.
 * T1 has none: the state is written to the delivery log instead of silently
 * dropping it.
 */
async function recordFallback(input: ProcessInput): Promise<void> {
  if (messageKind(input.row.messageKind) !== "utility" || input.row.channel === "sms") {
    return;
  }

  const smsReady = input.notifier.channels.includes("sms");

  await recordEvent({
    row: input.row,
    eventType: "fallback",
    status: smsReady ? "deferred" : "not_configured",
    nowIso: input.nowIso,
    error: smsReady ? "SMS fallback is not implemented yet." : "SMS fallback is not configured.",
    payload: { fallbackChannel: "sms" },
  });
}

async function processRow(input: ProcessInput): Promise<RowOutcome> {
  const { row, workerId, now, nowIso } = input;
  const kind = messageKind(row.messageKind);

  // Owner on/off switch, fail closed: a missing rule row (or a dedupe key
  // with no rule code) dead-letters as `automation_missing` instead of
  // sending a message nobody configured. A read error is transient and
  // retries within the attempt budget.
  const ruleCode = ruleCodeFromDedupeKey(row.dedupeKey);
  const audience = messageAudience(ruleCode);

  if (ruleCode === null) {
    return deadLetter(input, "automation_missing");
  }

  const rule = await findAutomationRuleByCode(ruleCode);

  if (rule.status === "error") {
    return retryOrFail(input, "Could not read the automation rule.");
  }

  if (rule.data === null) {
    return deadLetter(input, "automation_missing");
  }

  if (!rule.data.isEnabled) {
    return skipRow(input, "automation_disabled");
  }

  if (row.templateId === null) {
    return deadLetter(input, "template_missing");
  }

  const template = await findOutboxTemplate(row.templateId);

  if (template.status === "error") {
    return retryOrFail(input, "Could not read the message template.");
  }

  if (template.data === null) {
    return deadLetter(input, "template_missing");
  }

  if (!template.data.isActive) {
    return skipRow(input, "template_inactive");
  }

  let appointment: OutboxAppointment | null = null;

  if (row.appointmentId !== null) {
    const found = await findOutboxAppointment(row.appointmentId);

    if (found.status === "error") {
      return retryOrFail(input, "Could not read the appointment.");
    }

    appointment = found.data;

    if (
      appointment !== null &&
      TERMINAL_APPOINTMENT_STATUSES.has(appointment.status) &&
      !sendsAfterTerminal(ruleCode)
    ) {
      return skipRow(input, `appointment_${appointment.status}`);
    }

    if (appointment !== null && wasRescheduled(row, appointment)) {
      return skipRow(input, "appointment_rescheduled");
    }
  }

  let customerName = typeof row.payload.customer_name === "string" ? row.payload.customer_name : "";

  // Customer messages: the customer must exist and consent. Owner/desk
  // messages (the barber copy of A4, reports) are operational and carry their
  // own recipient; no customer consent applies to them.
  if (audience === "customer") {
    if (row.customerId === null) {
      return skipRow(input, "customer_missing");
    }

    const customer = await findCustomerById(row.customerId);

    if (customer.status === "error") {
      return retryOrFail(input, "Could not read the customer.");
    }

    if (customer.data === null) {
      return skipRow(input, "customer_missing");
    }

    customerName = customer.data.fullName;

    const consents = await listConsents(row.customerId);

    if (consents.status === "error") {
      return retryOrFail(input, "Could not read the customer consents.");
    }

    let marketingSentAt: string[] = [];

    if (kind === "marketing") {
      const sent = await listMarketingSentAt(
        row.customerId,
        new Date(now.getTime() - MARKETING_LOOKBACK_DAYS * 86_400_000).toISOString(),
      );

      if (sent.status === "error") {
        return retryOrFail(input, "Could not read the marketing history.");
      }

      marketingSentAt = sent.data;
    }

    const decision = decideMessagePolicy({
      messageKind: kind,
      consents: consents.data,
      now,
      timeZone: input.timeZone,
      marketingSentAt,
    });

    if (decision.status === "quiet_hours") {
      const scheduledAt = nextAllowedTime(now, input.timeZone);
      const marked = await deferOutboxRow({
        id: row.id,
        workerId,
        scheduledAtIso: scheduledAt.toISOString(),
        attempts: row.attempts,
        reason: "quiet_hours",
      });

      return marked.status === "ok" && marked.data ? "deferred" : "lost";
    }

    if (decision.status === "blocked") {
      return skipRow(input, decision.reason);
    }
  }

  // One typed channel decision before anything is sent (lib/automation/channels).
  const route = routeMessageChannel({
    requested: toChannel(row.channel),
    templateChannel: toChannel(template.data.channel),
    configured: input.notifier.channels,
    recipient: row.recipient,
    audience: messageAudience(ruleCode),
    kind,
  });

  if (route.status === "unavailable") {
    return deadLetter(input, reason("channel_unavailable", route.reason));
  }

  const variables = buildTemplateVariables({
    payload: row.payload,
    customerName,
    appointmentStartsAt: appointment?.startsAt ?? null,
    timeZone: input.timeZone,
  });

  const rendered = renderTemplate(template.data.body, variables);

  if (rendered.status === "error") {
    return deadLetter(input, reason("template_variables_missing", rendered.missing.join(",")));
  }

  // From here on the row is marked as sending: if this process dies, recovery
  // dead-letters it instead of resending.
  if (kind === "marketing") {
    const result = await reserveMarketingSend({ id: row.id, workerId, nowIso });
    if (result === "lost") return "lost";
    if (result !== "started") return skipRow(input, result);
  } else {
    const started = await markOutboxSendStarted({ id: row.id, workerId, nowIso });
    if (started.status === "error" || !started.data) return "lost";
  }

  let result: NotifierSendResult;

  try {
    result = await input.notifier.send({
      channel: route.channel,
      recipient: row.recipient,
      templateCode: template.data.code,
      providerTemplateName: template.data.providerTemplateName ?? undefined,
      templateVariables: template.data.variables,
      language: template.data.language,
      subject: template.data.name,
      body: rendered.text,
      variables,
      idempotencyKey: row.dedupeKey,
    });
  } catch {
    // A thrown adapter is an unknown outcome, never a safe retry.
    result = { status: "uncertain", error: "The notifier threw an error." };
  }

  if (result.status === "sent") {
    await recordEvent({
      row: row,
      eventType: "sent",
      status: "sent",
      nowIso,
      channel: route.channel,
      providerMessageId: result.providerMessageId,
    });
    // Even if this write loses the lease, the provider accepted the message:
    // it counts as sent and recovery will dead-letter the row as unknown.
    await markOutboxSent({
      id: row.id,
      workerId,
      providerMessageId: result.providerMessageId,
      nowIso,
      // Terminal: the customer has the calendar line; do not retain its token.
      payload: scrubOutboxPayload(row.payload),
    });

    return "sent";
  }

  if (result.status === "uncertain") {
    await recordEvent({
      row,
      eventType: "unknown_outcome",
      status: "unknown",
      nowIso,
      channel: route.channel,
      error: result.error,
      payload: { notifierCode: result.code ?? null },
    });
    await markOutboxFailed({
      id: row.id,
      workerId,
      error: reason("send_outcome_unknown", result.error),
      payload: scrubOutboxPayload(row.payload),
    });

    return "failed";
  }

  if (result.retryable && row.attempts < row.maxAttempts) {
    const scheduledAt = nextAttemptAt(now, row.attempts);
    await recordEvent({
      row,
      eventType: "failed",
      status: "failed",
      nowIso,
      channel: route.channel,
      error: result.error,
      payload: {
        retryAt: scheduledAt.toISOString(),
        notifierCode: result.code ?? null,
        providerCode: result.providerCode ?? null,
      },
    });
    const marked = await markOutboxRetry({
      id: row.id,
      workerId,
      scheduledAtIso: scheduledAt.toISOString(),
      error: result.error,
    });

    return marked.status === "ok" && marked.data ? "retried" : "lost";
  }

  return deadLetter(input, result.error, {
    channel: route.channel,
    payload: {
      notifierCode: result.code ?? null,
      providerCode: result.providerCode ?? null,
    },
  });
}

/** Recovers leases that outlived their worker; never resends a started send. */
async function recoverStaleLeases(input: {
  now: Date;
  nowIso: string;
  leaseSeconds: number;
  limit: number;
  summary: OutboxRunSummary;
}): Promise<boolean> {
  const cutoff = new Date(input.now.getTime() - input.leaseSeconds * 1_000).toISOString();
  const stale = await listStaleOutboxLeases({ lockedBeforeIso: cutoff, limit: input.limit });

  if (stale.status === "error") {
    return false;
  }

  for (const lease of stale.data) {
    if (lease.sendStartedAt !== null) {
      const failed = await failStaleOutboxLease({
        id: lease.id,
        lockedBy: lease.lockedBy,
        error: UNKNOWN_OUTCOME,
        sendStarted: true,
        payload: scrubOutboxPayload(lease.payload ?? {}),
      });

      if (failed.status === "ok" && failed.data) {
        await insertOutboxDeliveryEvent({
          outboxId: lease.id,
          eventType: "unknown_outcome",
          status: "unknown",
          occurredAtIso: input.nowIso,
          error: UNKNOWN_OUTCOME,
          payload: { attempts: lease.attempts, maxAttempts: lease.maxAttempts },
        });
        input.summary.failed += 1;
      }

      continue;
    }

    if (lease.attempts >= lease.maxAttempts) {
      const error = "The attempt budget was exhausted after a worker lease expired.";
      const failed = await failStaleOutboxLease({
        id: lease.id,
        lockedBy: lease.lockedBy,
        error,
        sendStarted: false,
        payload: scrubOutboxPayload(lease.payload ?? {}),
      });

      if (failed.status === "ok" && failed.data) {
        await insertOutboxDeliveryEvent({
          outboxId: lease.id,
          eventType: "failed",
          status: "failed",
          occurredAtIso: input.nowIso,
          error,
          payload: { attempts: lease.attempts, maxAttempts: lease.maxAttempts },
        });
        input.summary.failed += 1;
      }

      continue;
    }

    const requeued = await requeueStaleOutboxLease({
      id: lease.id,
      lockedBy: lease.lockedBy,
      error: "The worker lease expired before sending; the row was requeued.",
    });

    if (requeued.status === "ok" && requeued.data) {
      input.summary.recovered += 1;
    }
  }

  return true;
}

/** The shop zone from settings, falling back to the product default. */
async function shopTimeZone(): Promise<string> {
  const settings = await getBookingSettings();

  return settings.status === "ok" ? settings.data.timeZone : DEFAULT_TIME_ZONE;
}

/** Runs one worker pass and returns what happened, for the job endpoint. */
export async function runOutboxWorker(
  input: RunOutboxWorkerInput,
): Promise<ServiceResult<OutboxRunSummary>> {
  const now = input.now;
  const nowIso = now.toISOString();
  const batchSize = clamp(input.batchSize ?? OUTBOX_BATCH_SIZE, 1, 100);
  const workerId = input.workerId ?? `outbox-${randomUUID()}`;
  const notifier = input.notifier ?? selectNotifier();
  const timeZone = input.timeZone ?? (await shopTimeZone());

  const summary: OutboxRunSummary = {
    claimed: 0,
    sent: 0,
    skipped: 0,
    deferred: 0,
    retried: 0,
    failed: 0,
    recovered: 0,
  };

  const recovered = await recoverStaleLeases({
    now,
    nowIso,
    leaseSeconds: input.leaseSeconds ?? OUTBOX_LEASE_SECONDS,
    limit: batchSize,
    summary,
  });

  if (!recovered) {
    return unavailable();
  }

  const claimed = await claimOutboxBatch({ workerId, limit: batchSize, nowIso });

  if (claimed.status === "error") {
    return unavailable();
  }

  summary.claimed = claimed.data.length;

  for (const row of claimed.data) {
    const outcome = await processRow({ row, workerId, now, nowIso, notifier, timeZone });

    switch (outcome) {
      case "sent":
        summary.sent += 1;
        break;
      case "skipped":
        summary.skipped += 1;
        break;
      case "deferred":
        summary.deferred += 1;
        break;
      case "retried":
        summary.retried += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "lost":
        break;
    }
  }

  return { status: "ok", data: summary };
}
