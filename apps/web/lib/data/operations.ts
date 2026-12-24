import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { isPaymentStatus, type PaymentStatus } from "@/lib/domain/payments";

import { readAllPages } from "./pagination";

/**
 * Operations-report persistence (Phase 7 T4): the rows A14 (daily cash-up),
 * A24 (low stock) and A25 (weekly report) need, read with the service role
 * because the job runner has no staff session.
 *
 * The money math itself stays in lib/domain/cashup.ts and
 * lib/domain/insights.ts; this module only loads rows and maps them.
 *
 * `now` and the window are always inputs, so the scans are testable with a
 * fake clock.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

// ---------------------------------------------------------------------------
// One money/booking window
// ---------------------------------------------------------------------------

export interface OperationsPayment {
  id: string;
  appointmentId: string | null;
  amountPaise: number;
  status: PaymentStatus;
  method: string | null;
  capturedAt: string | null;
  createdAt: string;
}

export interface OperationsRefund {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
  processedAt: string | null;
  createdAt: string;
}

export interface OperationsAppointment {
  id: string;
  customerId: string;
  staffId: string;
  status: string;
  startsAt: string;
  cancelledAt: string | null;
  pricePaise: number;
  durationMinutes: number;
}

export interface OperationsStaff {
  id: string;
  displayName: string;
}

export interface OperationsCustomer {
  id: string;
  fullName: string;
}

export interface OperationsWindowRows {
  /** Window payments plus every payment a refund or the history points at. */
  payments: OperationsPayment[];
  refunds: OperationsRefund[];
  /** Appointments starting inside the window. */
  appointments: OperationsAppointment[];
  staff: OperationsStaff[];
  customers: OperationsCustomer[];
}

type PaymentDbRow = {
  id: string;
  appointment_id: string | null;
  amount_paise: number;
  status: string;
  method: string | null;
  captured_at: string | null;
  created_at: string;
};

type RefundDbRow = {
  id: string;
  payment_id: string;
  amount_paise: number;
  status: string;
  processed_at: string | null;
  created_at: string;
};

type AppointmentDbRow = {
  id: string;
  customer_id: string;
  staff_id: string;
  status: string;
  starts_at: string;
  cancelled_at: string | null;
  price_paise: number;
  duration_minutes: number;
};

type StaffDbRow = { id: string; display_name: string };
type CustomerDbRow = { id: string; full_name: string };

const PAYMENT_COLUMNS =
  "id, appointment_id, amount_paise, status, method, captured_at, created_at";
const REFUND_COLUMNS = "id, payment_id, amount_paise, status, processed_at, created_at";
const APPOINTMENT_COLUMNS =
  "id, customer_id, staff_id, status, starts_at, cancelled_at, price_paise, duration_minutes";

function mapPayment(row: PaymentDbRow): OperationsPayment {
  return {
    id: row.id,
    appointmentId: row.appointment_id,
    amountPaise: row.amount_paise,
    // A malformed status fails closed as terminal, like the admin money read.
    status: isPaymentStatus(row.status) ? row.status : "failed",
    method: row.method,
    capturedAt: row.captured_at,
    createdAt: row.created_at,
  };
}

function mapRefund(row: RefundDbRow): OperationsRefund {
  return {
    id: row.id,
    paymentId: row.payment_id,
    amountPaise: row.amount_paise,
    status: row.status === "processed" || row.status === "failed" ? row.status : "pending",
    processedAt: row.processed_at,
    createdAt: row.created_at,
  };
}

/**
 * Everything a cash-up or weekly report needs for one window, in one pass:
 * payments created or captured inside it, refunds created or processed inside
 * it, their parent payments, the window's appointments, staff and customers.
 *
 * With `includeAppointmentHistory` it also loads every payment and refund of
 * the window's appointments: the unpaid balance counts a deposit paid earlier.
 * A failed read fails the whole load rather than showing a half-total.
 */
export async function loadOperationsWindow(input: {
  fromIso: string;
  toIso: string;
  includeAppointmentHistory?: boolean;
}): Promise<DataResult<OperationsWindowRows>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const [created, captured, refundsCreated, refundsProcessed, appointments, staff] =
      await Promise.all([
        readAllPages<PaymentDbRow>((offset, limit) =>
          admin
            .from("payments")
            .select(PAYMENT_COLUMNS)
            .gte("created_at", input.fromIso)
            .lt("created_at", input.toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<PaymentDbRow>((offset, limit) =>
          admin
            .from("payments")
            .select(PAYMENT_COLUMNS)
            .gte("captured_at", input.fromIso)
            .lt("captured_at", input.toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<RefundDbRow>((offset, limit) =>
          admin
            .from("refunds")
            .select(REFUND_COLUMNS)
            .gte("created_at", input.fromIso)
            .lt("created_at", input.toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<RefundDbRow>((offset, limit) =>
          admin
            .from("refunds")
            .select(REFUND_COLUMNS)
            .gte("processed_at", input.fromIso)
            .lt("processed_at", input.toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<AppointmentDbRow>((offset, limit) =>
          admin
            .from("appointments")
            .select(APPOINTMENT_COLUMNS)
            .gte("starts_at", input.fromIso)
            .lt("starts_at", input.toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<StaffDbRow>((offset, limit) =>
          admin
            .from("staff")
            .select("id, display_name")
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
      ]);

    if (
      created === null ||
      captured === null ||
      refundsCreated === null ||
      refundsProcessed === null ||
      appointments === null ||
      staff === null
    ) {
      return FAILED;
    }

    const refundRows = new Map<string, RefundDbRow>();

    for (const row of [...refundsCreated, ...refundsProcessed]) {
      refundRows.set(row.id, row);
    }

    const paymentRows = new Map<string, PaymentDbRow>();

    for (const row of [...created, ...captured]) {
      paymentRows.set(row.id, row);
    }

    const appointmentIds = appointments.map((row) => row.id);
    const parentPaymentIds = [...new Set([...refundRows.values()].map((row) => row.payment_id))].filter(
      (id) => !paymentRows.has(id),
    );

    const [parents, appointmentPayments] = await Promise.all([
      parentPaymentIds.length === 0
        ? Promise.resolve([] as PaymentDbRow[])
        : readAllPages<PaymentDbRow>((offset, limit) =>
            admin
              .from("payments")
              .select(PAYMENT_COLUMNS)
              .in("id", parentPaymentIds)
              .order("id", { ascending: true })
              .range(offset, offset + limit - 1),
          ),
      input.includeAppointmentHistory !== true || appointmentIds.length === 0
        ? Promise.resolve([] as PaymentDbRow[])
        : readAllPages<PaymentDbRow>((offset, limit) =>
            admin
              .from("payments")
              .select(PAYMENT_COLUMNS)
              .in("appointment_id", appointmentIds)
              .order("id", { ascending: true })
              .range(offset, offset + limit - 1),
          ),
    ]);

    if (parents === null || appointmentPayments === null) {
      return FAILED;
    }

    for (const row of [...parents, ...appointmentPayments]) {
      paymentRows.set(row.id, row);
    }

    if (input.includeAppointmentHistory === true) {
      const appointmentIdSet = new Set(appointmentIds);
      const appointmentPaymentIds = [...paymentRows.values()]
        .filter(
          (row) => row.appointment_id !== null && appointmentIdSet.has(row.appointment_id),
        )
        .map((row) => row.id);

      if (appointmentPaymentIds.length > 0) {
        const historyRefunds = await readAllPages<RefundDbRow>((offset, limit) =>
          admin
            .from("refunds")
            .select(REFUND_COLUMNS)
            .in("payment_id", appointmentPaymentIds)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        );

        if (historyRefunds === null) {
          return FAILED;
        }

        for (const row of historyRefunds) {
          refundRows.set(row.id, row);
        }
      }
    }

    const customerIds = [...new Set(appointments.map((row) => row.customer_id))];
    const customers =
      customerIds.length === 0
        ? []
        : await readAllPages<CustomerDbRow>((offset, limit) =>
            admin
              .from("customers")
              .select("id, full_name")
              .in("id", customerIds)
              .order("id", { ascending: true })
              .range(offset, offset + limit - 1),
          );

    if (customers === null) {
      return FAILED;
    }

    return ok({
      payments: [...paymentRows.values()].map(mapPayment),
      refunds: [...refundRows.values()].map(mapRefund),
      appointments: appointments.map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        staffId: row.staff_id,
        status: row.status,
        startsAt: row.starts_at,
        cancelledAt: row.cancelled_at,
        pricePaise: row.price_paise,
        durationMinutes: row.duration_minutes,
      })),
      staff: staff.map((row) => ({ id: row.id, displayName: row.display_name })),
      customers: customers.map((row) => ({ id: row.id, fullName: row.full_name })),
    });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Owner configuration
// ---------------------------------------------------------------------------

/** The raw `settings` values the operations automations read, by key. */
export async function readOperationSettingValues(
  keys: readonly string[],
): Promise<DataResult<Map<string, unknown>>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("settings")
      .select("key, value")
      .in("key", [...keys]);

    if (error) {
      return FAILED;
    }

    return ok(
      new Map(
        ((data ?? []) as { key: string; value: unknown }[]).map((row) => [row.key, row.value]),
      ),
    );
  } catch {
    return FAILED;
  }
}

/** The owner's address for A26 when it is configured, or "" (never invented). */
export function developerAlertRecipient(settings: Map<string, unknown>): string {
  const value = settings.get("developer_alert_recipient");

  return typeof value === "string" ? value.trim() : "";
}

// ---------------------------------------------------------------------------
// A24: products, reorder list and the open-alert state
// ---------------------------------------------------------------------------

export interface StockProductRecord {
  id: string;
  sku: string;
  name: string;
  stockQuantity: number;
  reorderLevel: number;
}

type ProductDbRow = {
  id: string;
  sku: string;
  name: string;
  stock_quantity: number;
  reorder_level: number;
};

/**
 * Every active product. The "below reorder level" comparison is two columns,
 * which PostgREST cannot filter, and the catalogue is small (a barber shop's
 * retail shelf), so the caller compares in code.
 */
export async function listActiveProducts(): Promise<DataResult<StockProductRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const rows = await readAllPages<ProductDbRow>((offset, limit) =>
      admin
        .from("products")
        .select("id, sku, name, stock_quantity, reorder_level")
        .eq("is_active", true)
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1),
    );

    if (rows === null) {
      return FAILED;
    }

    return ok(
      rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        stockQuantity: row.stock_quantity,
        reorderLevel: row.reorder_level,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface ReorderAlertRecord {
  id: string;
  productId: string;
  reorderLevel: number;
  stockQuantity: number;
  openedAt: string;
  /** When the owner alert was queued; null means it still needs one. */
  notifiedAt: string | null;
}

type ReorderAlertDbRow = {
  id: string;
  product_id: string;
  reorder_level: number;
  stock_quantity: number;
  opened_at: string;
  notified_at: string | null;
};

const REORDER_ALERT_COLUMNS =
  "id, product_id, reorder_level, stock_quantity, opened_at, notified_at";

function mapReorderAlert(row: ReorderAlertDbRow): ReorderAlertRecord {
  return {
    id: row.id,
    productId: row.product_id,
    reorderLevel: row.reorder_level,
    stockQuantity: row.stock_quantity,
    openedAt: row.opened_at,
    notifiedAt: row.notified_at,
  };
}

/** The reorder list: one open alert per product that is below its level. */
export async function listOpenReorderAlerts(): Promise<DataResult<ReorderAlertRecord[]>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const rows = await readAllPages<ReorderAlertDbRow>((offset, limit) =>
      admin
        .from("product_reorder_alerts")
        .select(REORDER_ALERT_COLUMNS)
        .is("resolved_at", null)
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1),
    );
    return rows === null ? FAILED : ok(rows.map(mapReorderAlert));
  } catch {
    return FAILED;
  }
}

/**
 * Opens the reorder alert for a product, once. The partial unique index on the
 * open row makes a concurrent scan a duplicate: the existing alert is returned.
 */
export async function openReorderAlert(input: {
  productId: string;
  reorderLevel: number;
  stockQuantity: number;
  nowIso: string;
}): Promise<DataResult<ReorderAlertRecord>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("product_reorder_alerts")
      .insert({
        product_id: input.productId,
        reorder_level: input.reorderLevel,
        stock_quantity: input.stockQuantity,
        opened_at: input.nowIso,
      })
      .select(REORDER_ALERT_COLUMNS)
      .single();

    if (!error) {
      return ok(mapReorderAlert(data as ReorderAlertDbRow));
    }

    if (error.code === "23505") {
      const existing = await admin
        .from("product_reorder_alerts")
        .select(REORDER_ALERT_COLUMNS)
        .eq("product_id", input.productId)
        .is("resolved_at", null)
        .maybeSingle();

      if (existing.error) {
        return FAILED;
      }

      if (existing.data) {
        return ok(mapReorderAlert(existing.data as ReorderAlertDbRow));
      }
    }

    return FAILED;
  } catch {
    return FAILED;
  }
}

/** Records that the owner alert for this alert was queued. */
export async function markReorderAlertNotified(input: {
  id: string;
  nowIso: string;
}): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("product_reorder_alerts")
      .update({ notified_at: input.nowIso })
      .eq("id", input.id)
      .is("resolved_at", null)
      .is("notified_at", null)
      .select("id");

    return error === null && ((data ?? []) as { id: string }[]).length === 1
      ? ok(true)
      : FAILED;
  } catch {
    return FAILED;
  }
}

/** Closes the alert after a restock: the next drop opens a new one. */
export async function resolveReorderAlert(input: {
  id: string;
  nowIso: string;
  reason: string;
}): Promise<DataResult<true>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("product_reorder_alerts")
      .update({ resolved_at: input.nowIso, resolved_reason: input.reason })
      .eq("id", input.id)
      .is("resolved_at", null)
      .select("id");

    return error === null && ((data ?? []) as { id: string }[]).length === 1
      ? ok(true)
      : FAILED;
  } catch {
    return FAILED;
  }
}
