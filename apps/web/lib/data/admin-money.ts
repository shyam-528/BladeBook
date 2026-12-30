import type { SupabaseClient } from "@supabase/supabase-js";

import type { PaymentStatus } from "@/lib/domain/payments";
import { isPaymentStatus } from "@/lib/domain/payments";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

import { readAllPages } from "./pagination";

/**
 * Data layer for the Money admin area (Phase 6 T6, docs/SPEC.md §10).
 *
 * Every read and write goes through the signed-in staff member's Supabase
 * client, so row-level security is the second line of defence behind the role
 * checks in lib/server/admin-money.ts: the owner and receptionist can read
 * payments/refunds, only the owner can read or write expenses and commission
 * rules (supabase/migrations/20261209090700_rls_policies.sql). The service
 * role is never used here; audit rows are written separately by the service.
 *
 * Rows are mapped to camelCase. Money stays integer paise and timestamps stay
 * ISO strings in UTC. Mobiles are masked by the server service, never returned
 * raw to a page.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

async function staffClient(): Promise<SupabaseClient | null> {
  return createSupabaseAuthServerClient();
}

function joinName(joined: { name: string } | { name: string }[] | null): string | null {
  if (Array.isArray(joined)) {
    return joined[0]?.name ?? null;
  }

  return joined?.name ?? null;
}

function joinDisplayName(
  joined: { display_name: string } | { display_name: string }[] | null,
): string | null {
  if (Array.isArray(joined)) {
    return joined[0]?.display_name ?? null;
  }

  return joined?.display_name ?? null;
}

// ---------------------------------------------------------------------------
// Shared row types
// ---------------------------------------------------------------------------

export interface MoneyPaymentRow {
  id: string;
  appointmentId: string | null;
  customerId: string | null;
  amountPaise: number;
  currency: string;
  status: PaymentStatus;
  method: string | null;
  purpose: string;
  provider: string;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  appointmentStaffId?: string | null;
  collectedBy?: string | null;
  providerStatus: string | null;
  capturedAt: string | null;
  createdAt: string;
}

export interface MoneyRefundRow {
  id: string;
  paymentId: string;
  amountPaise: number;
  reason: string | null;
  status: "pending" | "processed" | "failed";
  providerRefundId: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface MoneyAppointmentRow {
  id: string;
  staffId: string;
  customerId: string;
  status: string;
  startsAt: string;
  pricePaise: number;
}

export interface MoneyStaffRow {
  id: string;
  displayName: string;
}

export interface MoneyCustomerRow {
  id: string;
  fullName: string;
  mobile: string;
}

export interface MoneyRows {
  /** Merged by id: the day's rows, refund parents and the day's appointment payments. */
  payments: MoneyPaymentRow[];
  refunds: MoneyRefundRow[];
  appointments: MoneyAppointmentRow[];
  staff: MoneyStaffRow[];
  customers: MoneyCustomerRow[];
}

type PaymentDbRow = {
  id: string;
  appointment_id: string | null;
  customer_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  method: string | null;
  purpose: string;
  provider: string;
  provider_payment_id: string | null;
  provider_order_id: string | null;
  assignment: { staff_id: string } | { staff_id: string }[] | null;
  collector: { display_name: string } | { display_name: string }[] | null;
  provider_status: string | null;
  captured_at: string | null;
  created_at: string;
};

type RefundDbRow = {
  id: string;
  payment_id: string;
  amount_paise: number;
  reason: string | null;
  status: string;
  provider_refund_id: string | null;
  processed_at: string | null;
  created_at: string;
};

type AppointmentDbRow = {
  id: string;
  staff_id: string;
  customer_id: string;
  status: string;
  starts_at: string;
  price_paise: number;
};

type StaffDbRow = { id: string; display_name: string };
type CustomerDbRow = { id: string; full_name: string; mobile: string };

const PAYMENT_COLUMNS =
  "id, appointment_id, customer_id, amount_paise, currency, status, method, purpose, provider, provider_payment_id, provider_order_id, provider_status, captured_at, created_at, collector:staff!collected_by_staff_id(display_name), assignment:appointments!appointment_id(staff_id)";

const REFUND_COLUMNS =
  "id, payment_id, amount_paise, reason, status, provider_refund_id, processed_at, created_at";

function mapPayment(row: PaymentDbRow): MoneyPaymentRow {
  return {
    id: row.id,
    appointmentId: row.appointment_id,
    customerId: row.customer_id,
    amountPaise: row.amount_paise,
    currency: row.currency,
    // The database enum guarantees a known value; a malformed row fails closed
    // as `failed` (terminal) rather than looking payable, like lib/data/payments.
    status: isPaymentStatus(row.status) ? row.status : "failed",
    method: row.method,
    purpose: row.purpose,
    provider: row.provider,
    providerPaymentId: row.provider_payment_id,
    providerOrderId: row.provider_order_id,
    appointmentStaffId:
      (Array.isArray(row.assignment) ? row.assignment[0] : row.assignment)?.staff_id ?? null,
    collectedBy: joinDisplayName(row.collector),
    providerStatus: row.provider_status,
    capturedAt: row.captured_at,
    createdAt: row.created_at,
  };
}

function mapRefund(row: RefundDbRow): MoneyRefundRow {
  return {
    id: row.id,
    paymentId: row.payment_id,
    amountPaise: row.amount_paise,
    reason: row.reason,
    status: row.status === "processed" || row.status === "failed" ? row.status : "pending",
    providerRefundId: row.provider_refund_id,
    processedAt: row.processed_at,
    createdAt: row.created_at,
  };
}

function uniqueIds(values: readonly (string | null)[]): string[] {
  return [...new Set(values.filter((value): value is string => value !== null && value !== ""))];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface MoneyLoadOptions {
  /**
   * Also load every payment and refund of the window's appointments. The
   * unpaid balance needs the whole history of an appointment (a deposit from
   * another day, a refund processed last week); a range export does not.
   * Off by default so a year-long export stays a small number of queries.
   */
  includeAppointmentHistory?: boolean;
}

/**
 * Everything the day view, the cash-up and a range export need, in one pass:
 *
 * 1. payments created or captured inside the window,
 * 2. refunds created or processed inside the window,
 * 3. the parent payments of those refunds (method and barber),
 * 4. with `includeAppointmentHistory`: every payment and refund of the
 *    window's appointments (the unpaid balance must count a deposit paid
 *    last week),
 * 5. the window's outstanding appointments, active staff and customers.
 *
 * Read-only; any failed query fails the whole load rather than showing a
 * half-total.
 */
export async function loadMoneyRows(
  fromIso: string,
  toIso: string,
  options: MoneyLoadOptions = {},
): Promise<DataResult<MoneyRows>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const [created, captured, refundsCreated, refundsProcessed, appointments, staff] =
      await Promise.all([
        readAllPages<PaymentDbRow>((offset, limit) =>
          client
            .from("payments")
            .select(PAYMENT_COLUMNS)
            .gte("created_at", fromIso)
            .lt("created_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<PaymentDbRow>((offset, limit) =>
          client
            .from("payments")
            .select(PAYMENT_COLUMNS)
            .gte("captured_at", fromIso)
            .lt("captured_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<RefundDbRow>((offset, limit) =>
          client
            .from("refunds")
            .select(REFUND_COLUMNS)
            .gte("created_at", fromIso)
            .lt("created_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<RefundDbRow>((offset, limit) =>
          client
            .from("refunds")
            .select(REFUND_COLUMNS)
            .gte("processed_at", fromIso)
            .lt("processed_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<AppointmentDbRow>((offset, limit) =>
          client
            .from("appointments")
            .select("id, staff_id, customer_id, status, starts_at, price_paise")
            .gte("starts_at", fromIso)
            .lt("starts_at", toIso)
            .order("id", { ascending: true })
            .range(offset, offset + limit - 1),
        ),
        readAllPages<StaffDbRow>((offset, limit) =>
          client
            .from("staff")
            .select("id, display_name")
            .eq("is_active", true)
            .order("sort_order", { ascending: true })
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

    const appointmentRows = appointments;
    const refundRows = new Map<string, RefundDbRow>();

    for (const row of [...refundsCreated, ...refundsProcessed]) {
      refundRows.set(row.id, row);
    }

    const paymentRows = new Map<string, PaymentDbRow>();

    for (const row of [...created, ...captured]) {
      paymentRows.set(row.id, row);
    }

    const parentPaymentIds = uniqueIds(
      [...refundRows.values()].map((row) => row.payment_id),
    ).filter((id) => !paymentRows.has(id));
    const appointmentIds = appointmentRows.map((row) => row.id);
    const wantsHistory = options.includeAppointmentHistory === true;

    const [parents, appointmentPayments] = await Promise.all([
      parentPaymentIds.length === 0
        ? Promise.resolve([] as PaymentDbRow[])
        : readAllPages<PaymentDbRow>((offset, limit) =>
            client
              .from("payments")
              .select(PAYMENT_COLUMNS)
              .in("id", parentPaymentIds)
              .order("id", { ascending: true })
              .range(offset, offset + limit - 1),
          ),
      !wantsHistory || appointmentIds.length === 0
        ? Promise.resolve([] as PaymentDbRow[])
        : readAllPages<PaymentDbRow>((offset, limit) =>
            client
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

    if (wantsHistory) {
      // Refunds processed before the window still reduce an appointment's paid
      // balance, so load them for the appointments' own payments too.
      const appointmentIdSet = new Set(appointmentIds);
      const appointmentPaymentIds = uniqueIds(
        [...paymentRows.values()]
          .filter((row) => row.appointment_id !== null && appointmentIdSet.has(row.appointment_id))
          .map((row) => row.id),
      );

      if (appointmentPaymentIds.length > 0) {
        const historyRefunds = await readAllPages<RefundDbRow>((offset, limit) =>
          client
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

    const customerIds = uniqueIds([
      ...[...paymentRows.values()].map((row) => row.customer_id),
      ...appointmentRows.map((row) => row.customer_id),
    ]);

    const customers =
      customerIds.length === 0
        ? []
        : await readAllPages<CustomerDbRow>((offset, limit) =>
            client
              .from("customers")
              .select("id, full_name, mobile")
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
      appointments: appointmentRows.map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        customerId: row.customer_id,
        status: row.status,
        startsAt: row.starts_at,
        pricePaise: row.price_paise,
      })),
      staff: staff.map((row) => ({
        id: row.id,
        displayName: row.display_name,
      })),
      customers: customers.map((row) => ({
        id: row.id,
        fullName: row.full_name,
        mobile: row.mobile,
      })),
    });
  } catch {
    return FAILED;
  }
}

/** Expenses spent inside the window, newest first (owner RLS). */
export interface MoneyExpenseRow {
  id: string;
  category: string;
  amountPaise: number;
  spentAt: string;
  note: string | null;
  createdAt: string;
}

type ExpenseDbRow = {
  id: string;
  category: string;
  amount_paise: number;
  spent_at: string;
  note: string | null;
  created_at: string;
};

export async function listExpenseRows(
  fromIso: string,
  toIso: string,
): Promise<DataResult<MoneyExpenseRow[]>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    // A year's expenses easily pass one PostgREST page, so read every page
    // instead of the old 200-row cap that silently dropped the rest.
    const rows = await readAllPages<ExpenseDbRow>((offset, limit) =>
      client
        .from("expenses")
        .select("id, category, amount_paise, spent_at, note, created_at")
        .gte("spent_at", fromIso)
        .lt("spent_at", toIso)
        .order("spent_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1),
    );

    if (rows === null) {
      return FAILED;
    }

    return ok(
      rows.map((row) => ({
        id: row.id,
        category: row.category,
        amountPaise: row.amount_paise,
        spentAt: row.spent_at,
        note: row.note,
        createdAt: row.created_at,
      })),
    );
  } catch {
    return FAILED;
  }
}

export interface InsertExpenseInput {
  category: string;
  amountPaise: number;
  /** ISO instant of the expense date's local midnight. */
  spentAtIso: string;
  note: string | null;
  createdBy: string;
}

/** Inserts one expense through the owner's session and returns its id. */
export async function insertExpenseRow(
  input: InsertExpenseInput,
): Promise<DataResult<{ id: string }>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const { data, error } = await client
      .from("expenses")
      .insert({
        category: input.category,
        amount_paise: input.amountPaise,
        spent_at: input.spentAtIso,
        note: input.note,
        created_by: input.createdBy,
      })
      .select("id")
      .single();

    if (error || !data) {
      return FAILED;
    }

    return ok({ id: (data as { id: string }).id });
  } catch {
    return FAILED;
  }
}

// ---------------------------------------------------------------------------
// Commission (owner RLS)
// ---------------------------------------------------------------------------

export interface MoneyCommissionRuleRow {
  id: string;
  staffId: string | null;
  staffName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  commissionPercent: number | string;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
}

export interface MoneyCommissionLineRow {
  appointmentId: string;
  staffId: string;
  serviceId: string | null;
  serviceName: string;
  startsAt: string;
  pricePaise: number;
  quantity: number;
}

export interface MoneyCommissionRows {
  rules: MoneyCommissionRuleRow[];
  lines: MoneyCommissionLineRow[];
  staff: MoneyStaffRow[];
}

type CommissionRuleDbRow = {
  id: string;
  staff_id: string | null;
  service_id: string | null;
  commission_percent: number | string;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
  staff: { display_name: string } | { display_name: string }[] | null;
  services: { name: string } | { name: string }[] | null;
};

type CommissionAppointmentDbRow = {
  id: string;
  staff_id: string;
  starts_at: string;
  appointment_services:
    { service_id: string; service_name: string; price_paise: number; quantity: number }[] | null;
};

/**
 * The commission rules and the completed service lines of the window. A rule
 * with a staff or service id shows that name; a null side is "all".
 */
export async function loadCommissionRows(
  fromIso: string,
  toIso: string,
): Promise<DataResult<MoneyCommissionRows>> {
  const client = await staffClient();

  if (!client) {
    return FAILED;
  }

  try {
    const [rules, visits, staff] = await Promise.all([
      readAllPages<CommissionRuleDbRow>((offset, limit) =>
        client
          .from("commission_rules")
          .select(
            "id, staff_id, service_id, commission_percent, effective_from, effective_to, is_active, staff(display_name), services(name)",
          )
          .order("effective_from", { ascending: false })
          .order("id", { ascending: true })
          .range(offset, offset + limit - 1),
      ),
      readAllPages<CommissionAppointmentDbRow>((offset, limit) =>
        client
          .from("appointments")
          .select(
            "id, staff_id, starts_at, appointment_services(service_id, service_name, price_paise, quantity)",
          )
          .eq("status", "completed")
          .gte("starts_at", fromIso)
          .lt("starts_at", toIso)
          .order("starts_at", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + limit - 1),
      ),
      readAllPages<StaffDbRow>((offset, limit) =>
        client
          .from("staff")
          .select("id, display_name")
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + limit - 1),
      ),
    ]);

    if (rules === null || visits === null || staff === null) {
      return FAILED;
    }

    const lines: MoneyCommissionLineRow[] = [];

    for (const row of visits) {
      for (const line of row.appointment_services ?? []) {
        lines.push({
          appointmentId: row.id,
          staffId: row.staff_id,
          serviceId: line.service_id,
          serviceName: line.service_name,
          startsAt: row.starts_at,
          pricePaise: line.price_paise,
          quantity: line.quantity,
        });
      }
    }

    return ok({
      rules: rules.map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        staffName: joinDisplayName(row.staff),
        serviceId: row.service_id,
        serviceName: joinName(row.services),
        commissionPercent: row.commission_percent,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        isActive: row.is_active,
      })),
      lines,
      staff: staff.map((row) => ({
        id: row.id,
        displayName: row.display_name,
      })),
    });
  } catch {
    return FAILED;
  }
}

export const HISTORY_PAGE_SIZE = 25;

/** Bounded, newest first, including payments whose appointment was on another day. */
export async function listPaymentHistory(page: number) {
  const client = await staffClient();
  if (!client) return FAILED;
  type HistoryRow = PaymentDbRow & {
    customer: CustomerDbRow | null;
    visit: { barber: StaffDbRow | null } | null;
  };
  try {
    const offset = (page - 1) * HISTORY_PAGE_SIZE;
    const { data, error } = await client
      .from("payments")
      .select(
        PAYMENT_COLUMNS +
          ", customer:customers!customer_id(full_name,mobile), visit:appointments!appointment_id(barber:staff!staff_id(display_name))",
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + HISTORY_PAGE_SIZE);
    if (error || !data) return FAILED;
    const rows = data as unknown as HistoryRow[];
    return ok({
      hasMore: rows.length > HISTORY_PAGE_SIZE,
      rows: rows.slice(0, HISTORY_PAGE_SIZE).map((row) => ({
        payment: mapPayment(row),
        customerName: row.customer?.full_name ?? null,
        mobile: row.customer?.mobile ?? null,
        barberName: row.visit?.barber?.display_name ?? null,
      })),
    });
  } catch {
    return FAILED;
  }
}
