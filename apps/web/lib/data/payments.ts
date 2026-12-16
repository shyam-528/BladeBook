import {
  canTransitionPayment,
  isPaymentStatus,
  PAYMENT_PURPOSES,
  type PaymentPurpose,
  type PaymentStatus,
} from "@/lib/domain/payments";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Payment and refund persistence (Phase 4 T2).
 *
 * Server-only: money rows are read and written with the service-role client;
 * row-level security on payments/refunds only lets staff roles see them and no
 * customer endpoint talks to these tables directly.
 *
 * Every amount is an integer number of paise. Rows are mapped to camelCase
 * records and timestamps stay ISO strings in UTC (docs/SPEC.md §5). No card,
 * UPI or credential data exists in these tables or in this module: only
 * provider ids, amounts, statuses and the raw provider status text.
 *
 * Status changes go through `transitionPaymentStatus`, which applies the
 * domain guard (`canTransitionPayment`) and then an optimistic
 * `where status = <the status it read>` update. A late or duplicate provider
 * event can therefore never move a captured payment backwards.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

const PAYMENT_COLUMNS =
  "id, appointment_id, customer_id, provider, provider_order_id, provider_link_id, provider_link_url, provider_status, provider_payment_id, amount_paise, currency, status, method, purpose, idempotency_key, notes, captured_at, failed_at, created_at, updated_at";

const REFUND_COLUMNS =
  "id, payment_id, provider_refund_id, amount_paise, reason, status, idempotency_key, processed_at, created_at, updated_at";

type PaymentRow = {
  id: string;
  appointment_id: string | null;
  customer_id: string | null;
  provider: string;
  provider_order_id: string | null;
  provider_link_id: string | null;
  provider_link_url: string | null;
  provider_status: string | null;
  provider_payment_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  method: string | null;
  purpose: string;
  idempotency_key: string;
  notes: Record<string, unknown> | null;
  captured_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
};

type RefundRow = {
  id: string;
  payment_id: string;
  provider_refund_id: string | null;
  amount_paise: number;
  reason: string | null;
  status: string;
  idempotency_key: string;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
};

export interface PaymentRecord {
  id: string;
  appointmentId: string | null;
  customerId: string | null;
  provider: string;
  providerOrderId: string | null;
  providerLinkId: string | null;
  providerLinkUrl: string | null;
  /** The provider's own status string, kept for the audit trail. */
  providerStatus: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  currency: string;
  status: PaymentStatus;
  method: string | null;
  purpose: PaymentPurpose;
  idempotencyKey: string;
  notes: Record<string, unknown>;
  capturedAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type RefundStatus = "pending" | "processed" | "failed";

export interface RefundRecord {
  id: string;
  paymentId: string;
  providerRefundId: string | null;
  amountPaise: number;
  reason: string | null;
  status: RefundStatus;
  idempotencyKey: string;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapPurpose(value: string): PaymentPurpose {
  return (PAYMENT_PURPOSES as readonly string[]).includes(value)
    ? (value as PaymentPurpose)
    : "other";
}

function mapPayment(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    appointmentId: row.appointment_id,
    customerId: row.customer_id,
    provider: row.provider,
    providerOrderId: row.provider_order_id,
    providerLinkId: row.provider_link_id,
    providerLinkUrl: row.provider_link_url,
    providerStatus: row.provider_status,
    providerPaymentId: row.provider_payment_id,
    amountPaise: row.amount_paise,
    currency: row.currency,
    // The database enum guarantees a known value; a malformed row fails
    // closed as `failed` (terminal) rather than looking payable.
    status: isPaymentStatus(row.status) ? row.status : "failed",
    method: row.method,
    purpose: mapPurpose(row.purpose),
    idempotencyKey: row.idempotency_key,
    notes: row.notes ?? {},
    capturedAt: row.captured_at,
    failedAt: row.failed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRefundStatus(value: string): RefundStatus {
  return value === "processed" || value === "failed" ? value : "pending";
}

function mapRefund(row: RefundRow): RefundRecord {
  return {
    id: row.id,
    paymentId: row.payment_id,
    providerRefundId: row.provider_refund_id,
    amountPaise: row.amount_paise,
    reason: row.reason,
    status: mapRefundStatus(row.status),
    idempotencyKey: row.idempotency_key,
    processedAt: row.processed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findPaymentById(id: string): Promise<DataResult<PaymentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq("id", id)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapPayment(data as PaymentRow) : null);
  } catch {
    return FAILED;
  }
}

/** The row for one provider idempotency key, or null. */
export async function findPaymentByIdempotencyKey(
  idempotencyKey: string,
): Promise<DataResult<PaymentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapPayment(data as PaymentRow) : null);
  } catch {
    return FAILED;
  }
}

/** One provider reference to look a payment up by (a webhook carries one). */
export type ProviderReference =
  | { providerPaymentId: string }
  | { providerLinkId: string }
  | { providerOrderId: string };

/**
 * The payment for a provider id, newest first when the id is not unique
 * (a payment link id is unique in practice but not constrained).
 */
export async function findPaymentByProviderReference(
  reference: ProviderReference,
): Promise<DataResult<PaymentRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const [column, value] =
    "providerPaymentId" in reference
      ? (["provider_payment_id", reference.providerPaymentId] as const)
      : "providerLinkId" in reference
        ? (["provider_link_id", reference.providerLinkId] as const)
        : (["provider_order_id", reference.providerOrderId] as const);

  try {
    const { data, error } = await admin
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq(column, value)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapPayment(data as PaymentRow) : null);
  } catch {
    return FAILED;
  }
}

/** Every payment of one appointment, newest first. */
export async function listPaymentsByAppointment(
  appointmentId: string,
): Promise<DataResult<PaymentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq("appointment_id", appointmentId)
      .order("created_at", { ascending: false });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as PaymentRow[]).map(mapPayment));
  } catch {
    return FAILED;
  }
}

export interface InsertPaymentInput {
  appointmentId: string;
  customerId: string | null;
  provider: string;
  providerOrderId?: string | null;
  providerLinkId?: string | null;
  providerLinkUrl?: string | null;
  providerStatus?: string | null;
  amountPaise: number;
  currency: string;
  status: PaymentStatus;
  purpose: PaymentPurpose;
  idempotencyKey: string;
  notes?: Record<string, unknown>;
}

/**
 * Inserts one payment. A duplicate idempotency key (two concurrent requests)
 * returns the row the winner wrote with `inserted: false`, so callers can hand
 * back the same payment instead of a 500.
 */
export async function insertPayment(
  input: InsertPaymentInput,
): Promise<DataResult<{ payment: PaymentRecord; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("payments")
      .insert({
        appointment_id: input.appointmentId,
        customer_id: input.customerId,
        provider: input.provider,
        provider_order_id: input.providerOrderId ?? null,
        provider_link_id: input.providerLinkId ?? null,
        provider_link_url: input.providerLinkUrl ?? null,
        provider_status: input.providerStatus ?? null,
        amount_paise: input.amountPaise,
        currency: input.currency,
        status: input.status,
        purpose: input.purpose,
        idempotency_key: input.idempotencyKey,
        notes: input.notes ?? {},
      })
      .select(PAYMENT_COLUMNS)
      .single();

    if (!error) {
      return ok({ payment: mapPayment(data as PaymentRow), inserted: true });
    }

    if (error.code === "23505") {
      const existing = await findPaymentByIdempotencyKey(input.idempotencyKey);

      if (existing.status === "ok" && existing.data !== null) {
        return ok({ payment: existing.data, inserted: false });
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** Stores provider ids/status learned after creation (never a status change). */
export async function updatePaymentProviderDetails(
  id: string,
  input: {
    providerStatus?: string;
    providerLinkId?: string;
    providerLinkUrl?: string;
    providerOrderId?: string;
  },
): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const update: Record<string, unknown> = {};

  if (input.providerStatus !== undefined) update.provider_status = input.providerStatus;
  if (input.providerLinkId !== undefined) update.provider_link_id = input.providerLinkId;
  if (input.providerLinkUrl !== undefined) update.provider_link_url = input.providerLinkUrl;
  if (input.providerOrderId !== undefined) update.provider_order_id = input.providerOrderId;

  if (Object.keys(update).length === 0) {
    return ok(true);
  }

  try {
    const { error } = await admin.from("payments").update(update).eq("id", id);

    return error ? FAILED : ok(true);
  } catch {
    return FAILED;
  }
}

export type PaymentTransitionOutcome = "ok" | "invalid" | "conflict";

export interface TransitionPaymentInput {
  id: string;
  to: PaymentStatus;
  nowIso: string;
  /** The provider payment id, only from a verified source. */
  providerPaymentId?: string;
  providerStatus?: string;
  method?: string;
}

/**
 * The only status writer. Applies the domain transition guard to the row as
 * read, then updates with `where status = <that status>` so a concurrent or
 * late writer cannot regress a captured payment.
 *
 * - `invalid`: the domain does not allow this move (a late webhook).
 * - `conflict`: another writer moved the row first; re-read and decide.
 */
export async function transitionPaymentStatus(
  input: TransitionPaymentInput,
): Promise<DataResult<PaymentTransitionOutcome>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const current = await admin
      .from("payments")
      .select("status")
      .eq("id", input.id)
      .maybeSingle();

    if (current.error) {
      return FAILED;
    }

    const from = (current.data as { status: string } | null)?.status;

    if (from === undefined) {
      return ok("conflict");
    }

    if (!canTransitionPayment(from, input.to)) {
      return ok("invalid");
    }

    if (from === input.to) {
      // Duplicate event: already there. Provider details may still be new,
      // but they are written by the verified webhook, not by this no-op.
      return ok("ok");
    }

    const update: Record<string, unknown> = { status: input.to };

    if (input.to === "captured") update.captured_at = input.nowIso;
    if (input.to === "failed") update.failed_at = input.nowIso;
    if (input.providerPaymentId !== undefined) update.provider_payment_id = input.providerPaymentId;
    if (input.providerStatus !== undefined) update.provider_status = input.providerStatus;
    if (input.method !== undefined) update.method = input.method;

    const { data, error } = await admin
      .from("payments")
      .update(update)
      .eq("id", input.id)
      .eq("status", from)
      .select("id");

    if (error) {
      // 23505: another payment row already owns this provider payment id.
      return error.code === "23505" ? ok("conflict") : FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1 ? "ok" : "conflict");
  } catch {
    return FAILED;
  }
}

export async function findRefundByIdempotencyKey(
  idempotencyKey: string,
): Promise<DataResult<RefundRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("refunds")
      .select(REFUND_COLUMNS)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapRefund(data as RefundRow) : null);
  } catch {
    return FAILED;
  }
}

/** The refund row for one provider refund id (`rfnd_...`), or null. */
export async function findRefundByProviderRefundId(
  providerRefundId: string,
): Promise<DataResult<RefundRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("refunds")
      .select(REFUND_COLUMNS)
      .eq("provider_refund_id", providerRefundId)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapRefund(data as RefundRow) : null);
  } catch {
    return FAILED;
  }
}

/** Every refund of one payment, newest first. */
export async function listRefundsByPayment(
  paymentId: string,
): Promise<DataResult<RefundRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("refunds")
      .select(REFUND_COLUMNS)
      .eq("payment_id", paymentId)
      .order("created_at", { ascending: false });

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as RefundRow[]).map(mapRefund));
  } catch {
    return FAILED;
  }
}

export interface InsertRefundInput {
  paymentId: string;
  providerRefundId?: string | null;
  amountPaise: number;
  reason?: string | null;
  status: RefundStatus;
  idempotencyKey: string;
  processedAt?: string | null;
}

/** Inserts one refund; a duplicate idempotency key returns the existing row. */
export async function insertRefund(
  input: InsertRefundInput,
): Promise<DataResult<{ refund: RefundRecord; inserted: boolean }>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("refunds")
      .insert({
        payment_id: input.paymentId,
        provider_refund_id: input.providerRefundId ?? null,
        amount_paise: input.amountPaise,
        reason: input.reason ?? null,
        status: input.status,
        idempotency_key: input.idempotencyKey,
        processed_at: input.processedAt ?? null,
      })
      .select(REFUND_COLUMNS)
      .single();

    if (!error) {
      return ok({ refund: mapRefund(data as RefundRow), inserted: true });
    }

    if (error.code === "23505") {
      const existing = await findRefundByIdempotencyKey(input.idempotencyKey);

      if (existing.status === "ok" && existing.data !== null) {
        return ok({ refund: existing.data, inserted: false });
      }

      // Another writer (the refund webhook) may have stored the same provider
      // refund under its own key first; adopt that row instead of failing.
      if (input.providerRefundId !== undefined && input.providerRefundId !== null) {
        const byProvider = await findRefundByProviderRefundId(input.providerRefundId);

        if (byProvider.status === "ok" && byProvider.data !== null) {
          return ok({ refund: byProvider.data, inserted: false });
        }
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** Moves a refund out of `pending` (or records the same status twice, harmlessly). */
export async function updateRefundStatus(
  id: string,
  input: {
    status: RefundStatus;
    providerRefundId?: string;
    processedAt?: string;
    /** When set, only a row still in this status is updated (optimistic guard). */
    fromStatus?: RefundStatus;
  },
): Promise<DataResult<boolean>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const update: Record<string, unknown> = { status: input.status };

    if (input.providerRefundId !== undefined) {
      update.provider_refund_id = input.providerRefundId;
    }

    if (input.processedAt !== undefined) {
      update.processed_at = input.processedAt;
    }

    let query = admin.from("refunds").update(update).eq("id", id);

    if (input.fromStatus !== undefined) {
      query = query.eq("status", input.fromStatus);
    }

    const { data, error } = await query.select("id");

    if (error) {
      return FAILED;
    }

    return ok(((data ?? []) as { id: string }[]).length === 1);
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Daily reconciliation reads (Phase 4 T5)
// ---------------------------------------------------------------------------

/** Deduplicates and drops blank provider ids before an `in` filter. */
function uniqueIds(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter((value) => value.length > 0))];
}

/**
 * Awaits one query and merges its rows into `into` by id.
 * Returns false on a database error (the caller reports one failure).
 */
async function collectRows<T extends { id: string }>(
  query: PromiseLike<{ data: unknown; error: unknown }>,
  into: Map<string, T>,
): Promise<boolean> {
  try {
    const { data, error } = await query;

    if (error) {
      return false;
    }

    for (const row of (data ?? []) as T[]) {
      into.set(row.id, row);
    }

    return true;
  } catch {
    return false;
  }
}

export interface ReconciliationPaymentQuery {
  /** Inclusive start of the shop day, ISO UTC. */
  fromIso: string;
  /** Exclusive end of the shop day, ISO UTC. */
  toIso: string;
  /** Provider payment ids from the day's provider list (for cross-day rows). */
  providerPaymentIds?: readonly string[];
  /** Provider order ids from the day's provider list. */
  providerOrderIds?: readonly string[];
}

/**
 * Every stored payment the daily reconciliation needs, merged by id:
 *
 * 1. created inside the day window,
 * 2. captured inside the day window (a payment created the day before),
 * 3. carrying a provider payment id the provider listed for the day,
 * 4. carrying a provider order id the provider listed for the day.
 *
 * Read-only. The union is deliberate: reconciling only `created_at` would call
 * a payment that crossed midnight missing on one of the two days.
 */
export async function listPaymentsForReconciliation(
  query: ReconciliationPaymentQuery,
): Promise<DataResult<PaymentRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const rows = new Map<string, PaymentRow>();
  const select = () => admin.from("payments").select(PAYMENT_COLUMNS);
  const providerPaymentIds = uniqueIds(query.providerPaymentIds);
  const providerOrderIds = uniqueIds(query.providerOrderIds);

  try {
    if (
      !(await collectRows(
        select().gte("created_at", query.fromIso).lt("created_at", query.toIso),
        rows,
      ))
    ) {
      return FAILED;
    }

    if (
      !(await collectRows(
        select().gte("captured_at", query.fromIso).lt("captured_at", query.toIso),
        rows,
      ))
    ) {
      return FAILED;
    }

    if (
      providerPaymentIds.length > 0 &&
      !(await collectRows(select().in("provider_payment_id", providerPaymentIds), rows))
    ) {
      return FAILED;
    }

    if (
      providerOrderIds.length > 0 &&
      !(await collectRows(select().in("provider_order_id", providerOrderIds), rows))
    ) {
      return FAILED;
    }

    return ok(
      [...rows.values()]
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
        .map(mapPayment),
    );
  } catch {
    return FAILED;
  }
}

export interface ReconciliationRefundQuery {
  /** Inclusive start of the shop day, ISO UTC. */
  fromIso: string;
  /** Exclusive end of the shop day, ISO UTC. */
  toIso: string;
  /** Stored payments loaded for the day: all of their refunds are included. */
  paymentIds?: readonly string[];
  /** Provider refund ids from the day's provider list. */
  providerRefundIds?: readonly string[];
}

/**
 * Every stored refund the daily reconciliation needs, merged by id: created
 * or processed inside the day window, belonging to a loaded payment, or
 * carrying a provider refund id the provider listed. Read-only.
 */
export async function listRefundsForReconciliation(
  query: ReconciliationRefundQuery,
): Promise<DataResult<RefundRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  const rows = new Map<string, RefundRow>();
  const select = () => admin.from("refunds").select(REFUND_COLUMNS);
  const paymentIds = uniqueIds(query.paymentIds);
  const providerRefundIds = uniqueIds(query.providerRefundIds);

  try {
    if (
      !(await collectRows(
        select().gte("created_at", query.fromIso).lt("created_at", query.toIso),
        rows,
      ))
    ) {
      return FAILED;
    }

    if (
      !(await collectRows(
        select().gte("processed_at", query.fromIso).lt("processed_at", query.toIso),
        rows,
      ))
    ) {
      return FAILED;
    }

    if (paymentIds.length > 0 && !(await collectRows(select().in("payment_id", paymentIds), rows))) {
      return FAILED;
    }

    if (
      providerRefundIds.length > 0 &&
      !(await collectRows(select().in("provider_refund_id", providerRefundIds), rows))
    ) {
      return FAILED;
    }

    return ok(
      [...rows.values()]
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
        .map(mapRefund),
    );
  } catch {
    return FAILED;
  }
}
