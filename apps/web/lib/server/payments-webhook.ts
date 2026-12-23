import { createHash } from "node:crypto";
import { findCustomerById } from "@/lib/data/booking";
import {
  enqueueNotification,
  findAutomationRuleByCode,
  findMessageTemplateById,
  type MessageChannel,
} from "@/lib/data/outbox";
import {
  findPaymentByProviderReference,
  findRefundByProviderRefundId,
  insertRefund,
  listPaymentsByAppointment,
  listRefundsByPayment,
  transitionPaymentStatus,
  updatePaymentProviderDetails,
  updateRefundStatus,
  type PaymentRecord,
  type RefundRecord,
  type RefundStatus,
} from "@/lib/data/payments";
import {
  insertWebhookEvent,
  updateWebhookEventStatus,
  type WebhookEventRecord,
  type WebhookEventStatus,
} from "@/lib/data/webhooks";
import { isPaidStatus } from "@/lib/domain/payments";
import { receiptNumberFor } from "@/lib/domain/receipt";
import { selectPaymentProvider } from "@/lib/integrations/payments";
import { type PaymentProvider } from "@/lib/integrations/payments/types";
import { enqueueBookingConfirmation } from "@/lib/server/booking-automation";
import { redeemCouponAfterConfirm } from "@/lib/server/coupons";
import { buildReceiptForPayment, settlePaymentSuccess } from "@/lib/server/payments";

/**
 * Razorpay webhook handling (Phase 4 T3).
 *
 * ## Order of operations
 *
 * 1. Verify `X-Razorpay-Signature` (HMAC-SHA256 of the **raw** body with the
 *    webhook secret, constant time) before anything is parsed. A forged or
 *    unsigned delivery is rejected and never touches the database
 *    (docs/SPEC.md §2 rule 6).
 * 2. Record the event in `webhook_events`, unique on `(provider, event_id)`.
 *    The event id is the `x-razorpay-event-id` header (Razorpay's documented
 *    de-duplication key), or a content hash when the header is missing. A
 *    duplicate whose first delivery already succeeded is a no-op 200; a
 *    duplicate of a failed delivery is retried.
 * 3. Dispatch by event type. Payment success goes through
 *    `settlePaymentSuccess`, the only writer that can mark a payment captured.
 *    It confirms a live hold, or refunds and offers alternatives when the slot
 *    was lost (docs/SPEC.md §6). Everything is guarded by
 *    `canTransitionPayment` and the optimistic status update, so a replayed or
 *    out-of-order event can never regress a captured payment or refund twice
 *    (the refund idempotency key is `refund:<payment id>`).
 * 4. Enqueue the A12 receipt / A13 refund outbox rows. The payload carries what
 *    the Phase 5 sender needs (A12: the receipt, its number and path; A13: the
 *    refund status and amount) and the dedupe key
 *    `<rule>:<appointment>:<payment or refund>` keeps one row per message, so a
 *    replayed webhook enqueues nothing new. The worker re-checks the current
 *    status before sending. Phase 5 sends them; this module never sends a
 *    message.
 *
 * ## Status codes
 *
 * - 200: handled, duplicate, ignored or permanently failed (recorded).
 * - 400: the signed body is not valid JSON.
 * - 401: missing or invalid signature (never processed).
 * - 503: retryable failure (database down, or the provider down during a
 *   refund that must happen), so Razorpay retries.
 *
 * Rate limiting is deliberately not applied: the signature is the
 * authentication and Razorpay retries must not be throttled away.
 */

const EVENT_PROVIDER = "razorpay" as const;

const RULE_A12 = "a12_payment_receipt";
const RULE_A13 = "a13_refund";

/** Payment rows that still await money. */
const OPEN_PAYMENT_STATUSES: ReadonlySet<string> = new Set(["created", "pending", "authorized"]);

export interface WebhookResult {
  status: number;
  body: {
    data?: Record<string, unknown>;
    error?: { code: string; message: string };
  };
}

function okResult(data: Record<string, unknown>): WebhookResult {
  return { status: 200, body: { data } };
}

function errorResult(status: number, code: string, message: string): WebhookResult {
  return { status, body: { error: { code, message } } };
}

export interface RazorpayWebhookInput {
  /** The exact bytes received, as text. Never a parsed and re-serialised body. */
  rawBody: string;
  /** `X-Razorpay-Signature`, or null when the header is missing. */
  signature: string | null;
  /** `x-razorpay-event-id`, or null when the header is missing. */
  eventId: string | null;
  now: Date;
}

/**
 * Verifies, records and processes one Razorpay webhook delivery.
 * Never throws: every outcome is a status and a JSON body.
 */
export async function handleRazorpayWebhook(input: RazorpayWebhookInput): Promise<WebhookResult> {
  const { rawBody, signature, eventId, now } = input;

  let provider: PaymentProvider;

  try {
    provider = selectPaymentProvider();
  } catch {
    return errorResult(
      503,
      "PAYMENT_UNAVAILABLE",
      "Payments are not configured. The event was not processed.",
    );
  }

  if (!provider.verifyWebhookSignature({ rawBody, signature })) {
    // Includes the missing-header and missing-secret cases: fail closed.
    return errorResult(401, "INVALID_SIGNATURE", "The webhook signature is invalid.");
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return errorResult(400, "VALIDATION_ERROR", "The webhook body is not valid JSON.");
  }

  const event = asRecord(parsed);

  if (event === null) {
    return errorResult(400, "VALIDATION_ERROR", "The webhook body must be a JSON object.");
  }

  const eventType = asString(event.event) ?? null;
  const payload = asRecord(event.payload) ?? {};
  const resolvedEventId = (eventId ?? "").trim() || contentEventId(rawBody);

  const recorded = await insertWebhookEvent({
    provider: EVENT_PROVIDER,
    eventId: resolvedEventId,
    eventType,
    payload: event,
    signatureVerified: true,
  });

  if (recorded.status === "error") {
    return errorResult(
      503,
      "INTERNAL_ERROR",
      "The event could not be recorded; it will be retried.",
    );
  }

  const stored: WebhookEventRecord = recorded.data.event;

  if (!recorded.data.inserted && isFinal(stored.status)) {
    return okResult({
      eventId: resolvedEventId,
      eventType,
      status: "duplicate",
    });
  }

  let outcome: EventOutcome;

  try {
    outcome = await dispatchEvent(eventType, payload, now);
  } catch {
    outcome = { kind: "retry", reason: "unexpected error while processing the event" };
  }

  switch (outcome.kind) {
    case "retry":
      await updateWebhookEventStatus(stored.id, { status: "failed", error: outcome.reason });
      return errorResult(
        503,
        "PAYMENT_UNAVAILABLE",
        "The event could not be fully processed; it will be retried.",
      );
    case "failed":
      await updateWebhookEventStatus(stored.id, { status: "failed", error: outcome.reason });
      return okResult({ eventId: resolvedEventId, eventType, status: "failed" });
    case "ignored":
      await updateWebhookEventStatus(stored.id, {
        status: "ignored",
        error: outcome.reason ?? null,
        processedAt: now.toISOString(),
      });
      return okResult({ eventId: resolvedEventId, eventType, status: "ignored" });
    case "processed":
      await updateWebhookEventStatus(stored.id, {
        status: "processed",
        processedAt: now.toISOString(),
      });
      return okResult({ eventId: resolvedEventId, eventType, status: "processed" });
  }
}

function isFinal(status: WebhookEventStatus): boolean {
  return status === "processed" || status === "ignored";
}

function contentEventId(rawBody: string): string {
  return `body_${createHash("sha256").update(rawBody).digest("hex")}`;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

type EventOutcome =
  | { kind: "processed" }
  | { kind: "ignored"; reason?: string }
  /** Permanently failed (bad amount, ...): recorded, acknowledged, no retry. */
  | { kind: "failed"; reason: string }
  /** Transient (database or provider down): 503 so Razorpay retries. */
  | { kind: "retry"; reason: string };

async function dispatchEvent(
  eventType: string | null,
  payload: Record<string, unknown>,
  now: Date,
): Promise<EventOutcome> {
  switch (eventType) {
    case "payment.captured":
    case "payment_link.paid":
      return handlePaymentCaptured(payload, now);
    case "payment.failed":
      return handlePaymentFailed(payload, now);
    case "refund.created":
    case "refund.processed":
    case "refund.failed":
      return handleRefund(payload, now);
    default:
      // Unknown events are recorded (the webhook_events row) and ignored.
      return {
        kind: "ignored",
        reason: eventType === null ? "missing event type" : `unhandled event type ${eventType}`,
      };
  }
}

// ---------------------------------------------------------------------------
// Payment captured / payment link paid
// ---------------------------------------------------------------------------

async function handlePaymentCaptured(
  payload: Record<string, unknown>,
  now: Date,
): Promise<EventOutcome> {
  const paymentEntity = entityFrom(payload, "payment");

  if (paymentEntity === null) {
    return { kind: "ignored", reason: "no payment entity" };
  }

  const providerPaymentId = asString(paymentEntity.id);

  if (providerPaymentId === undefined) {
    return { kind: "ignored", reason: "no provider payment id" };
  }

  const linkId = asString(entityFrom(payload, "payment_link")?.id);
  const found = await findPaymentForEntity(paymentEntity, linkId === undefined ? [] : [linkId]);

  if (found.kind === "error") {
    return { kind: "retry", reason: "could not read the payment" };
  }

  if (found.kind === "none") {
    return { kind: "ignored", reason: "no matching payment" };
  }

  const payment = found.payment;
  const amountPaise = asNumber(paymentEntity.amount);

  if (amountPaise !== undefined && amountPaise !== payment.amountPaise) {
    // Never settle an amount we did not ask for. Retrying cannot fix it;
    // the owner sees the failed event and reconciliation (T5) catches it.
    return {
      kind: "failed",
      reason: `amount mismatch: webhook ${amountPaise} paise, stored ${payment.amountPaise} paise`,
    };
  }

  const providerStatus = asString(paymentEntity.status);
  const settlement = await settlePaymentSuccess({
    paymentId: payment.id,
    providerPaymentId,
    ...(providerStatus === undefined ? {} : { providerStatus }),
    now,
  });

  switch (settlement.outcome) {
    case "confirmed":
    case "already_settled": {
      // A1: the booking is confirmed by the verified payment. The raw manage
      // token is gone by now (only its hash is stored), so this message has no
      // calendar line; My bookings is the manage path.
      //
      // Deliberately NOT folded into the transactional confirm RPC: that RPC
      // guards on a live hold, while a captured payment is honoured after
      // the hold lapses (the exclusion constraint re-checks the slot), and
      // settlePaymentSuccess would read an A1 failure as "slot lost" and
      // refund captured money. Here a lost A1 enqueue is audit-logged and
      // the healing sweep re-queues it for the confirmed booking
      // (queueMissingConfirmedAppointmentMessages), and a replayed webhook
      // re-runs this same dedupe-safe enqueue.
      if (payment.appointmentId !== null && payment.customerId !== null) {
        await enqueueBookingConfirmation({
          appointmentId: payment.appointmentId,
          customerId: payment.customerId,
          now,
        });
      }

      // The booking is confirmed (now or earlier): count its coupon
      // redemption if one was applied. Exactly once by the guarded marker.
      if (payment.appointmentId !== null) {
        await redeemCouponAfterConfirm(payment.appointmentId, now);
      }

      const receipt = await buildReceiptForPayment(payment.id, now);

      return enqueueForRule({
        ruleCode: RULE_A12,
        appointmentId: payment.appointmentId,
        customerId: payment.customerId,
        entityId: payment.id,
        // Template values use the template's own variable names
        // (message_templates.variables); operational fields stay camelCase.
        payload: {
          payment_id: payment.id,
          appointmentId: payment.appointmentId,
          amountPaise: payment.amountPaise,
          purpose: payment.purpose,
          status: "captured",
          capturedAt: now.toISOString(),
          receiptNumber: receiptNumberFor(payment.id),
          receiptPath: `/api/v1/payments/${payment.id}/receipt`,
          // The full receipt for the sender; null when it could not be built
          // (the sender can still fetch receiptPath). Never fails the webhook.
          receipt: receipt.status === "ok" ? receipt.data : null,
        },
        now,
      });
    }
    case "refunded":
      return enqueueRefundNotice(
        payment,
        settlement.refundId ?? null,
        settlement.refundStatus ?? "processed",
        settlement.refundAmountPaise ?? payment.amountPaise,
        settlement.alternatives,
        now,
      );
    case "refund_pending":
      // The customer's money must come back; the provider is down. Razorpay
      // retries and the refund idempotency key makes the retry safe.
      return { kind: "retry", reason: "the automatic refund could not be completed yet" };
    case "ignored":
      return { kind: "ignored", reason: "the payment is already in a final state" };
    case "failed":
      return { kind: "retry", reason: "the settlement could not be stored" };
  }
}

// ---------------------------------------------------------------------------
// Payment failed
// ---------------------------------------------------------------------------

async function handlePaymentFailed(
  payload: Record<string, unknown>,
  now: Date,
): Promise<EventOutcome> {
  const entity = entityFrom(payload, "payment");

  if (entity === null) {
    return { kind: "ignored", reason: "no payment entity" };
  }

  const found = await findPaymentForEntity(entity, [], { useNotes: false });

  if (found.kind === "error") {
    return { kind: "retry", reason: "could not read the payment" };
  }

  if (found.kind === "none") {
    return { kind: "ignored", reason: "no matching payment" };
  }

  const payment = found.payment;

  if (isPaidStatus(payment.status)) {
    // Out-of-order: a stale failure must never touch captured money.
    return { kind: "ignored", reason: "the payment is already paid" };
  }

  const providerPaymentId = asString(entity.id);
  const providerStatus = asString(entity.status) ?? "failed";

  if (payment.providerLinkId !== null) {
    // A payment link stays payable after a failed attempt. Marking the row
    // failed would make a later successful retry unsettleable, so only the
    // provider's status is recorded; the lifecycle status stays open.
    const updated = await updatePaymentProviderDetails(payment.id, { providerStatus });

    return updated.status === "error"
      ? { kind: "retry", reason: "could not record the failure" }
      : { kind: "processed" };
  }

  const transitioned = await transitionPaymentStatus({
    id: payment.id,
    to: "failed",
    nowIso: now.toISOString(),
    ...(providerPaymentId === undefined ? {} : { providerPaymentId }),
    providerStatus,
  });

  if (transitioned.status === "error") {
    return { kind: "retry", reason: "could not record the failure" };
  }

  return transitioned.data === "ok"
    ? { kind: "processed" }
    : { kind: "ignored", reason: "the payment already moved on" };
}

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

async function handleRefund(payload: Record<string, unknown>, now: Date): Promise<EventOutcome> {
  const refundEntity = entityFrom(payload, "refund");
  const paymentEntity = entityFrom(payload, "payment");

  if (refundEntity === null) {
    return { kind: "ignored", reason: "no refund entity" };
  }

  const providerRefundId = asString(refundEntity.id);
  const providerPaymentId = asString(refundEntity.payment_id) ?? asString(paymentEntity?.id);

  if (providerRefundId === undefined || providerPaymentId === undefined) {
    return { kind: "ignored", reason: "no refund or payment id" };
  }

  const amountPaise = asNumber(refundEntity.amount);

  if (amountPaise === undefined || amountPaise <= 0) {
    return { kind: "ignored", reason: "no refund amount" };
  }

  if (paymentEntity !== null && paymentEntity.captured === false) {
    // Razorpay auto-refunds payments it never captured. Not our money to settle.
    return { kind: "ignored", reason: "auto-refund of an uncaptured payment" };
  }

  const paymentLookup = await findPaymentByProviderReference({ providerPaymentId });

  if (paymentLookup.status === "error") {
    return { kind: "retry", reason: "could not read the payment" };
  }

  if (paymentLookup.data === null) {
    return { kind: "ignored", reason: "no matching payment" };
  }

  const payment = paymentLookup.data;
  const status = mapRefundStatus(asString(refundEntity.status));
  const recorded = await recordRefund({
    payment,
    providerRefundId,
    amountPaise,
    status,
    now,
  });

  if (recorded.kind === "retry") {
    return recorded;
  }

  const refund = recorded.refund;

  if (status === "processed") {
    const totalRefunded = asNumber(paymentEntity?.amount_refunded) ?? amountPaise;
    const target = totalRefunded >= payment.amountPaise ? "refunded" : "partially_refunded";
    const transitioned = await transitionPaymentStatus({
      id: payment.id,
      to: target,
      nowIso: now.toISOString(),
      providerStatus: "refunded",
    });

    if (transitioned.status === "error") {
      return { kind: "retry", reason: "could not update the payment" };
    }
    // "invalid"/"conflict" is a stale or duplicate refund event: keep the
    // payment status as it is (never regress) but still tell the customer.
  }

  if (status === "pending") {
    // The outcome is not known yet; refund.processed/failed will enqueue A13.
    return { kind: "processed" };
  }

  const queued = await enqueueForRule({
    ruleCode: RULE_A13,
    appointmentId: payment.appointmentId,
    customerId: payment.customerId,
    entityId: refund.id,
    payload: {
      refund_id: refund.id,
      payment_id: payment.id,
      appointmentId: payment.appointmentId,
      amountPaise,
      refund_status: status,
      providerRefundId: refund.providerRefundId,
      processedAt: refund.processedAt,
      receiptNumber: receiptNumberFor(payment.id),
    },
    now,
  });

  return queued;
}

function mapRefundStatus(value: string | undefined): RefundStatus {
  if (value === "processed") return "processed";
  if (value === "failed") return "failed";

  return "pending";
}

type RecordRefundResult = { kind: "ok"; refund: RefundRecord } | { kind: "retry"; reason: string };

/**
 * Upserts the refund row for one provider refund, idempotently:
 * 1. a row already carries the provider refund id;
 * 2. else a pending row of the same amount with no provider id is adopted
 *    (the webhook beat our own insert);
 * 3. else a row is inserted under `provider:<refund id>`.
 * A processed refund never regresses to pending or failed.
 */
async function recordRefund(input: {
  payment: PaymentRecord;
  providerRefundId: string;
  amountPaise: number;
  status: RefundStatus;
  now: Date;
}): Promise<RecordRefundResult> {
  const byProvider = await findRefundByProviderRefundId(input.providerRefundId);

  if (byProvider.status === "error") {
    return { kind: "retry", reason: "could not read the refund" };
  }

  if (byProvider.data !== null) {
    const existing = byProvider.data;
    const next: RefundStatus = existing.status === "processed" ? "processed" : input.status;

    if (next !== existing.status) {
      const updated = await updateRefundStatus(existing.id, {
        status: next,
        ...(next === "processed" ? { processedAt: input.now.toISOString() } : {}),
      });

      if (updated.status === "error") {
        return { kind: "retry", reason: "could not update the refund" };
      }
    }

    return { kind: "ok", refund: { ...existing, status: next } };
  }

  const rows = await listRefundsByPayment(input.payment.id);

  if (rows.status === "error") {
    return { kind: "retry", reason: "could not read the refunds" };
  }

  const adoptable = rows.data.find(
    (row) => row.providerRefundId === null && row.amountPaise === input.amountPaise,
  );

  if (adoptable !== undefined) {
    const updated = await updateRefundStatus(adoptable.id, {
      status: input.status,
      providerRefundId: input.providerRefundId,
      ...(input.status === "processed" ? { processedAt: input.now.toISOString() } : {}),
    });

    if (updated.status === "error") {
      return { kind: "retry", reason: "could not update the refund" };
    }

    return {
      kind: "ok",
      refund: { ...adoptable, status: input.status, providerRefundId: input.providerRefundId },
    };
  }

  const inserted = await insertRefund({
    paymentId: input.payment.id,
    providerRefundId: input.providerRefundId,
    amountPaise: input.amountPaise,
    reason: "provider_webhook",
    status: input.status,
    idempotencyKey: `provider:${input.providerRefundId}`,
    processedAt: input.status === "processed" ? input.now.toISOString() : null,
  });

  if (inserted.status === "error") {
    return { kind: "retry", reason: "could not record the refund" };
  }

  return { kind: "ok", refund: inserted.data.refund };
}

// ---------------------------------------------------------------------------
// Outbox (A12/A13): enqueue only, never send
// ---------------------------------------------------------------------------

/**
 * How many alternative starts an A13 payload carries. The message offers a few
 * times; the full fresh list is answered by the booking API, so the stored
 * payload stays small.
 */
const MAX_OFFERED_ALTERNATIVES = 3;

async function enqueueRefundNotice(
  payment: PaymentRecord,
  refundId: string | null,
  refundStatus: RefundStatus,
  amountPaise: number,
  alternatives: readonly { startsAt: string; staffId: string }[] | undefined,
  now: Date,
): Promise<EventOutcome> {
  const offered = (alternatives ?? []).slice(0, MAX_OFFERED_ALTERNATIVES);

  return enqueueForRule({
    ruleCode: RULE_A13,
    appointmentId: payment.appointmentId,
    customerId: payment.customerId,
    entityId: refundId ?? payment.id,
    payload: {
      refund_id: refundId,
      payment_id: payment.id,
      appointmentId: payment.appointmentId,
      amountPaise,
      refund_status: refundStatus,
      receiptNumber: receiptNumberFor(payment.id),
      // Other times to offer in the same message (docs/SPEC.md §6: a late
      // payment is refunded and the customer is offered other times). Absent
      // when the refund was not caused by a lost slot, e.g. a plain refund.
      ...(offered.length === 0 ? {} : { alternatives: offered }),
    },
    now,
  });
}

interface EnqueueForRuleInput {
  ruleCode: string;
  appointmentId: string | null;
  customerId: string | null;
  /** Payment or refund id: makes the dedupe key deterministic across retries. */
  entityId: string;
  payload: Record<string, unknown>;
  now: Date;
}

/**
 * Enqueues one automation message. The dedupe key is
 * `<rule>:<appointment>:<payment or refund>`: the appointment plus the rule
 * identifies the message and the money row makes it stable across retries
 * (the migration comment's "appointment, rule and scheduled time", with the
 * money row in place of the clock).
 */
async function enqueueForRule(input: EnqueueForRuleInput): Promise<EventOutcome> {
  if (input.customerId === null) {
    // Nothing to address (for example a payment without a customer).
    return { kind: "processed" };
  }

  const customer = await findCustomerById(input.customerId);

  if (customer.status === "error") {
    return { kind: "retry", reason: "could not read the customer" };
  }

  if (customer.data === null || customer.data.mobile.length === 0) {
    return { kind: "processed" };
  }

  const rule = await findAutomationRuleByCode(input.ruleCode);

  if (rule.status === "error") {
    return { kind: "retry", reason: "could not read the automation rule" };
  }

  const channel: MessageChannel = rule.data?.channel ?? "whatsapp";
  let templateId = rule.data?.templateId ?? null;

  if (templateId !== null) {
    const template = await findMessageTemplateById(templateId);

    if (template.status === "error") {
      return { kind: "retry", reason: "could not read the message template" };
    }

    if (template.data === null) {
      templateId = null;
    }
  }

  const enqueued = await enqueueNotification({
    dedupeKey: `${input.ruleCode}:${input.appointmentId ?? "none"}:${input.entityId}`,
    customerId: input.customerId,
    appointmentId: input.appointmentId,
    templateId,
    channel,
    recipient: customer.data.mobile,
    payload: input.payload,
    scheduledAt: input.now.toISOString(),
  });

  if (enqueued.status === "error") {
    return { kind: "retry", reason: "could not enqueue the message" };
  }

  return { kind: "processed" };
}

// ---------------------------------------------------------------------------
// Payment lookup
// ---------------------------------------------------------------------------

type PaymentLookup =
  { kind: "found"; payment: PaymentRecord } | { kind: "none" } | { kind: "error" };

/**
 * Maps a provider entity to our payment row, in decreasing confidence:
 * provider payment id, payment link id (ours or from the event), order id, then
 * the `appointment_id` note we set when creating the link.
 */
async function findPaymentForEntity(
  entity: Record<string, unknown>,
  linkIds: readonly string[],
  options: { useNotes?: boolean } = {},
): Promise<PaymentLookup> {
  const providerPaymentId = asString(entity.id);

  if (providerPaymentId !== undefined) {
    const byPayment = await findPaymentByProviderReference({ providerPaymentId });

    if (byPayment.status === "error") return { kind: "error" };
    if (byPayment.data !== null) return { kind: "found", payment: byPayment.data };
  }

  const linkCandidates = [...linkIds, asString(entity.payment_link_id)].filter(
    (value): value is string => value !== undefined,
  );

  for (const linkId of linkCandidates) {
    const byLink = await findPaymentByProviderReference({ providerLinkId: linkId });

    if (byLink.status === "error") return { kind: "error" };
    if (byLink.data !== null) return { kind: "found", payment: byLink.data };
  }

  const orderId = asString(entity.order_id);

  if (orderId !== undefined) {
    const byOrder = await findPaymentByProviderReference({ providerOrderId: orderId });

    if (byOrder.status === "error") return { kind: "error" };
    if (byOrder.data !== null) return { kind: "found", payment: byOrder.data };
  }

  const notes = asRecord(entity.notes);
  const appointmentId = options.useNotes === false ? undefined : asString(notes?.appointment_id);

  if (appointmentId !== undefined) {
    const rows = await listPaymentsByAppointment(appointmentId);

    if (rows.status === "error") return { kind: "error" };

    const candidate =
      rows.data.find((row) => OPEN_PAYMENT_STATUSES.has(row.status) || isPaidStatus(row.status)) ??
      rows.data[0];

    if (candidate !== undefined) {
      return { kind: "found", payment: candidate };
    }
  }

  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Parsing helpers (the body is already signature-verified)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** `payload.<key>.entity` from a Razorpay webhook body. */
function entityFrom(payload: Record<string, unknown>, key: string): Record<string, unknown> | null {
  return asRecord(asRecord(payload[key])?.entity);
}
