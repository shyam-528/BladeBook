import type { AdminStaffIdentity } from "@/lib/admin/access";
import {
  canCreateExpense,
  canExportMoney,
  canViewCommission,
  canViewExpenses,
  canViewMoney,
  summariseCommission,
  type CommissionLine,
  type CommissionRule,
  type CommissionStaffTotal,
} from "@/lib/admin/money";
import { buildMoneyCsv, moneyCsvFilename, type MoneyCsvRow } from "@/lib/admin/money-csv";
import { expenseWriteSchema } from "@/lib/admin/money-schemas";
import { dayWindow, maskMobile, SHOP_TIME_ZONE, zonedWallTimeToInstant } from "@/lib/admin/today";
import {
  insertExpenseRow,
  listExpenseRows,
  loadCommissionRows,
  loadMoneyRows,
  listPaymentHistory,
  type MoneyCommissionRuleRow,
  type MoneyExpenseRow,
  type MoneyPaymentRow,
} from "@/lib/data/admin-money";
import { insertAuditLog } from "@/lib/data/booking";
import {
  summariseCashUp,
  type CashUpMethodTotal,
  type CashUpSummary,
  type CashUpUnpaid,
} from "@/lib/domain/cashup";
import { type PaymentStatus } from "@/lib/domain/payments";
import { localDateKey } from "@/lib/datetime";
import { serviceError, type ServiceResult } from "@/lib/server/errors";

/**
 * Money services (Phase 6 T6, docs/SPEC.md §10, UX §6.5).
 *
 * Every function takes the actor resolved by `requireAdminArea("money")` and
 * re-applies the role matrix before touching data - the guard in the page, the
 * server action or the export route is the entry check, this is the decision.
 * The database enforces the same rules again with row-level security.
 *
 * Nothing here marks a payment paid: payment status is webhook-only
 * (docs/SPEC.md §2 rule 6). The Money area reads money and records expenses.
 *
 * Totals are integer paise, summed by lib/domain/cashup.ts - never in the
 * browser and never through rupees.
 */

export type MoneyActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

function ok<T>(data: T): ServiceResult<T> {
  return { status: "ok", data };
}

function forbidden(message: string): ServiceResult<never> {
  return { status: "error", error: serviceError("FORBIDDEN", message, 403) };
}

function validation(message: string): ServiceResult<never> {
  return { status: "error", error: serviceError("VALIDATION_ERROR", message, 400) };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Money is unavailable right now. Please try again.",
      503,
    ),
  };
}

function inWindow(instant: string | null, fromIso: string, toIso: string): boolean {
  if (instant === null) {
    return false;
  }

  const ms = Date.parse(instant);
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);

  return (
    Number.isFinite(ms) && Number.isFinite(from) && Number.isFinite(to) && ms >= from && ms < to
  );
}

// ---------------------------------------------------------------------------
// Day view
// ---------------------------------------------------------------------------

export interface MoneyPaymentView {
  id: string;
  /** Captured time, or created time for a payment that has not been captured. */
  occurredAt: string;
  appointmentId: string | null;
  customerName: string | null;
  mobileMasked: string | null;
  barberName: string | null;
  method: string | null;
  status: PaymentStatus;
  purpose: string;
  amountPaise: number;
  providerRef: string | null;
  collectedBy?: string | null;
  providerStatus: string | null;
}

export interface MoneyRefundView {
  id: string;
  occurredAt: string;
  paymentId: string;
  appointmentId: string | null;
  customerName: string | null;
  barberName: string | null;
  method: string | null;
  status: "pending" | "processed" | "failed";
  amountPaise: number;
  providerRef: string | null;
  reason: string | null;
}

export interface CashUpStaffView {
  staffId: string | null;
  /** null when the row has no staff (unassigned) or the name is unknown. */
  staffName: string | null;
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
}

export interface CashUpUnpaidView extends CashUpUnpaid {
  canCollect?: boolean;
  barberName: string | null;
  customerName: string | null;
  mobileMasked: string | null;
}

export interface CashUpView {
  capturedPaise: number;
  refundedPaise: number;
  netPaise: number;
  byMethod: CashUpMethodTotal[];
  byStaff: CashUpStaffView[];
  unpaid: CashUpUnpaidView[];
  counts: CashUpSummary["counts"];
}

export interface MoneyDayView {
  day: string;
  payments: MoneyPaymentView[];
  refunds: MoneyRefundView[];
  cashUp: CashUpView;
}

function occurredAtOf(payment: { capturedAt: string | null; createdAt: string }): string {
  return payment.capturedAt ?? payment.createdAt;
}

function mapCashUp(
  summary: CashUpSummary,
  names: {
    canCollect: (id: string) => boolean;
    staffName: (id: string | null) => string | null;
    customerName: (id: string) => string | null;
    customerMobile: (id: string) => string | null;
  },
): CashUpView {
  return {
    capturedPaise: summary.capturedPaise,
    refundedPaise: summary.refundedPaise,
    netPaise: summary.netPaise,
    byMethod: summary.byMethod,
    byStaff: summary.byStaff.map((row) => ({
      staffId: row.staffId,
      staffName: names.staffName(row.staffId),
      capturedPaise: row.capturedPaise,
      refundedPaise: row.refundedPaise,
      netPaise: row.netPaise,
    })),
    unpaid: summary.unpaid.map((row) => ({
      ...row,
      canCollect: names.canCollect(row.appointmentId),
      barberName: names.staffName(row.staffId),
      customerName: names.customerName(row.appointmentId),
      mobileMasked: names.customerMobile(row.appointmentId),
    })),
    counts: summary.counts,
  };
}

/** One shop day: payments, refunds and the A14 cash-up summary. */
export async function loadMoneyDay(
  actor: MoneyActor,
  day: string,
): Promise<ServiceResult<MoneyDayView>> {
  if (!canViewMoney(actor.role)) {
    return forbidden("Your role cannot open the Money area.");
  }

  const window = dayWindow(day);

  if (window === null) {
    return validation("That date is not valid.");
  }

  const loaded = await loadMoneyRows(window.startsAt, window.endsAt, {
    includeAppointmentHistory: true,
  });

  if (loaded.status === "error") {
    return unavailable();
  }

  const rows = loaded.data;
  const staffById = new Map(rows.staff.map((row) => [row.id, row.displayName] as const));
  const customerById = new Map(rows.customers.map((row) => [row.id, row] as const));
  const appointmentById = new Map(rows.appointments.map((row) => [row.id, row] as const));
  const paymentById = new Map(rows.payments.map((row) => [row.id, row] as const));

  const appointmentCustomer = (appointmentId: string | null) =>
    appointmentId === null
      ? undefined
      : customerById.get(appointmentById.get(appointmentId)?.customerId ?? "");
  const paymentCustomer = (payment: MoneyPaymentRow) =>
    (payment.customerId === null ? undefined : customerById.get(payment.customerId)) ??
    appointmentCustomer(payment.appointmentId);
  const staffNameFor = (payment: MoneyPaymentRow): string | null => {
    const { appointmentId } = payment;
    const staffId =
      appointmentId === null
        ? undefined
        : (appointmentById.get(appointmentId)?.staffId ?? payment.appointmentStaffId ?? undefined);

    return staffId === undefined ? null : (staffById.get(staffId) ?? null);
  };

  const summary = summariseCashUp({
    fromIso: window.startsAt,
    toIso: window.endsAt,
    payments: rows.payments.map((payment) => ({
      id: payment.id,
      appointmentStaffId: payment.appointmentStaffId,
      appointmentId: payment.appointmentId,
      amountPaise: payment.amountPaise,
      status: payment.status,
      method: payment.method,
      capturedAt: payment.capturedAt,
      createdAt: payment.createdAt,
    })),
    refunds: rows.refunds.map((refund) => ({
      id: refund.id,
      paymentId: refund.paymentId,
      amountPaise: refund.amountPaise,
      status: refund.status,
      processedAt: refund.processedAt,
      createdAt: refund.createdAt,
    })),
    appointments: rows.appointments.map((appointment) => ({
      id: appointment.id,
      staffId: appointment.staffId,
      status: appointment.status,
      pricePaise: appointment.pricePaise,
      startsAt: appointment.startsAt,
    })),
  });

  return ok({
    day,
    payments: rows.payments
      .filter((payment) => inWindow(occurredAtOf(payment), window.startsAt, window.endsAt))
      .map((payment) => {
        const customer = paymentCustomer(payment);

        return {
          id: payment.id,
          occurredAt: occurredAtOf(payment),
          appointmentId: payment.appointmentId,
          customerName: customer?.fullName ?? null,
          mobileMasked: customer === undefined ? null : maskMobile(customer.mobile),
          barberName: staffNameFor(payment),
          method: payment.method,
          status: payment.status,
          purpose: payment.purpose,
          amountPaise: payment.amountPaise,
          providerRef: payment.providerPaymentId ?? payment.providerOrderId,
          collectedBy: payment.collectedBy,
          providerStatus: payment.providerStatus,
        };
      })
      .sort(
        (left, right) =>
          right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id),
      ),
    refunds: rows.refunds
      .filter((refund) =>
        inWindow(refund.processedAt ?? refund.createdAt, window.startsAt, window.endsAt),
      )
      .map((refund) => {
        const parent = paymentById.get(refund.paymentId);
        const customer = parent === undefined ? undefined : paymentCustomer(parent);

        return {
          id: refund.id,
          occurredAt: refund.processedAt ?? refund.createdAt,
          paymentId: refund.paymentId,
          appointmentId: parent?.appointmentId ?? null,
          customerName: customer?.fullName ?? null,
          barberName: parent === undefined ? null : staffNameFor(parent),
          method: parent?.method ?? null,
          status: refund.status,
          amountPaise: refund.amountPaise,
          providerRef: refund.providerRefundId,
          reason: refund.reason,
        };
      })
      .sort(
        (left, right) =>
          right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id),
      ),
    cashUp: mapCashUp(summary, {
      canCollect: (id) =>
        !rows.payments.some(
          (p) =>
            p.appointmentId === id &&
            (p.provider === "desk" ||
              ["authorized", "pending", "created", "refunded", "partially_refunded"].includes(
                p.status,
              ) ||
              rows.refunds.some((r) => r.paymentId === p.id && r.status !== "failed")),
        ),
      staffName: (id) => (id === null ? null : (staffById.get(id) ?? null)),
      customerName: (appointmentId) => appointmentCustomer(appointmentId)?.fullName ?? null,
      customerMobile: (appointmentId) => {
        const customer = appointmentCustomer(appointmentId);

        return customer === undefined ? null : maskMobile(customer.mobile);
      },
    }),
  });
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export interface ExpenseView {
  id: string;
  category: string;
  amountPaise: number;
  spentAt: string;
  note: string | null;
  createdAt: string;
}

export interface ExpenseDayView {
  day: string;
  rows: ExpenseView[];
  totalPaise: number;
  canCreate: boolean;
}

function expenseView(row: MoneyExpenseRow): ExpenseView {
  return {
    id: row.id,
    category: row.category,
    amountPaise: row.amountPaise,
    spentAt: row.spentAt,
    note: row.note,
    createdAt: row.createdAt,
  };
}

/** Expenses of one shop day, with their integer-paise total. Owner only. */
export async function loadExpenses(
  actor: MoneyActor,
  day: string,
): Promise<ServiceResult<ExpenseDayView>> {
  if (!canViewExpenses(actor.role)) {
    return forbidden("Only the owner can see expenses.");
  }

  const window = dayWindow(day);

  if (window === null) {
    return validation("That date is not valid.");
  }

  const rows = await listExpenseRows(window.startsAt, window.endsAt);

  if (rows.status === "error") {
    return unavailable();
  }

  return ok({
    day,
    rows: rows.data.map(expenseView),
    totalPaise: rows.data.reduce((sum, row) => sum + Math.max(0, row.amountPaise), 0),
    canCreate: canCreateExpense(actor.role),
  });
}

/**
 * Records one expense for the owner and audits it. The amount left the Zod
 * schema as integer paise; the date becomes the local midnight instant so the
 * row falls inside exactly one shop day.
 */
export async function createExpense(
  actor: MoneyActor,
  input: unknown,
): Promise<ServiceResult<{ id: string }>> {
  if (!canCreateExpense(actor.role)) {
    return forbidden("Only the owner can record expenses.");
  }

  const parsed = expenseWriteSchema.safeParse(input);

  if (!parsed.success) {
    return validation("Check the expense details and try again.");
  }

  const spentAtMs = zonedWallTimeToInstant(parsed.data.spentOn, "00:00", SHOP_TIME_ZONE);

  if (spentAtMs === null) {
    return validation("That date is not valid.");
  }

  const spentAtIso = new Date(spentAtMs).toISOString();
  const written = await insertExpenseRow({
    category: parsed.data.category,
    amountPaise: parsed.data.amountPaise,
    spentAtIso,
    note: parsed.data.note,
    createdBy: actor.staffId,
  });

  if (written.status === "error") {
    return unavailable();
  }

  // Best effort, like the rest of the app: a failed audit never undoes a save.
  // The note is free text; the audit stores only its length.
  await insertAuditLog({
    action: "money.expense.create",
    entityTable: "expenses",
    entityId: written.data.id,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    after: {
      category: parsed.data.category,
      amountPaise: parsed.data.amountPaise,
      spentAt: spentAtIso,
      noteLength: parsed.data.note?.length ?? 0,
    },
  });

  return ok(written.data);
}

// ---------------------------------------------------------------------------
// Commission
// ---------------------------------------------------------------------------

export interface CommissionStaffView extends CommissionStaffTotal {
  staffName: string | null;
}

export interface CommissionView {
  from: string;
  to: string;
  rules: MoneyCommissionRuleRow[];
  rows: CommissionStaffView[];
  totalBasePaise: number;
  totalCommissionPaise: number;
  linesWithoutRule: number;
  completedLines: number;
}

/**
 * Rules as stored plus the computed commission per barber for the period.
 * Only completed appointments count; each service line uses the most specific
 * active rule effective that day (lib/admin/money.ts).
 */
export async function loadCommission(
  actor: MoneyActor,
  from: string,
  to: string,
): Promise<ServiceResult<CommissionView>> {
  if (!canViewCommission(actor.role)) {
    return forbidden("Only the owner can see commission.");
  }

  const start = dayWindow(from);
  const end = dayWindow(to);

  if (start === null || end === null || from > to) {
    return validation("That date range is not valid.");
  }

  const loaded = await loadCommissionRows(start.startsAt, end.endsAt);

  if (loaded.status === "error") {
    return unavailable();
  }

  const staffById = new Map(loaded.data.staff.map((row) => [row.id, row.displayName] as const));
  const rules: CommissionRule[] = loaded.data.rules.map((rule) => ({
    id: rule.id,
    staffId: rule.staffId,
    serviceId: rule.serviceId,
    commissionPercent: rule.commissionPercent,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
    isActive: rule.isActive,
  }));
  const lines: CommissionLine[] = loaded.data.lines.map((line) => ({
    appointmentId: line.appointmentId,
    staffId: line.staffId,
    serviceId: line.serviceId,
    serviceName: line.serviceName,
    day: localDateKey(line.startsAt, SHOP_TIME_ZONE),
    amountPaise: line.pricePaise * Math.max(1, line.quantity),
  }));
  const summary = summariseCommission(rules, lines);

  return ok({
    from,
    to,
    rules: loaded.data.rules,
    rows: summary.rows.map((row) => ({
      ...row,
      staffName: staffById.get(row.staffId) ?? null,
    })),
    totalBasePaise: summary.totalBasePaise,
    totalCommissionPaise: summary.totalCommissionPaise,
    linesWithoutRule: summary.linesWithoutRule,
    completedLines: lines.length,
  });
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

export interface MoneyExport {
  csv: string;
  filename: string;
  rowCount: number;
}

/**
 * One CSV of payments, refunds and (for the owner) expenses in the range.
 * Server-generated and escaped by lib/admin/money-csv.ts; no token or raw
 * mobile is ever included. The download itself is audit-logged.
 */
export async function exportMoneyCsv(
  actor: MoneyActor,
  from: string,
  to: string,
): Promise<ServiceResult<MoneyExport>> {
  if (!canExportMoney(actor.role)) {
    return forbidden("Your role cannot export money.");
  }

  const start = dayWindow(from);
  const end = dayWindow(to);

  if (start === null || end === null || from > to) {
    return validation("That date range is not valid.");
  }

  const loaded = await loadMoneyRows(start.startsAt, end.endsAt);

  if (loaded.status === "error") {
    return unavailable();
  }

  const expenses = canViewExpenses(actor.role)
    ? await listExpenseRows(start.startsAt, end.endsAt)
    : ({ status: "ok", data: [] } as const);

  if (expenses.status === "error") {
    return unavailable();
  }

  const rows = loaded.data;
  const staffById = new Map(rows.staff.map((row) => [row.id, row.displayName] as const));
  const customerById = new Map(rows.customers.map((row) => [row.id, row] as const));
  const appointmentById = new Map(rows.appointments.map((row) => [row.id, row] as const));
  const paymentById = new Map(rows.payments.map((row) => [row.id, row] as const));

  const customerFor = (payment: MoneyPaymentRow | undefined) => {
    if (payment === undefined) {
      return undefined;
    }

    const fromAppointment =
      payment.appointmentId === null
        ? undefined
        : customerById.get(appointmentById.get(payment.appointmentId)?.customerId ?? "");

    return (
      (payment.customerId === null ? undefined : customerById.get(payment.customerId)) ??
      fromAppointment
    );
  };
  const barberFor = (appointmentId: string | null): string | null => {
    const staffId =
      appointmentId === null ? undefined : appointmentById.get(appointmentId)?.staffId;

    return staffId === undefined ? null : (staffById.get(staffId) ?? null);
  };

  const csvRows: MoneyCsvRow[] = [];

  for (const payment of rows.payments) {
    if (!inWindow(occurredAtOf(payment), start.startsAt, end.endsAt)) {
      continue;
    }

    const customer = customerFor(payment);

    csvRows.push({
      type: "payment",
      occurredAt: occurredAtOf(payment),
      appointmentId: payment.appointmentId,
      barber: barberFor(payment.appointmentId),
      customer: customer?.fullName ?? null,
      mobileMasked: customer === undefined ? null : maskMobile(customer.mobile),
      method: payment.method,
      status: payment.status,
      amountPaise: payment.amountPaise,
      providerRef: payment.providerPaymentId ?? payment.providerOrderId,
      note: payment.purpose,
    });
  }

  for (const refund of rows.refunds) {
    if (!inWindow(refund.processedAt ?? refund.createdAt, start.startsAt, end.endsAt)) {
      continue;
    }

    const parent = paymentById.get(refund.paymentId);
    const customer = customerFor(parent);

    csvRows.push({
      type: "refund",
      occurredAt: refund.processedAt ?? refund.createdAt,
      appointmentId: parent?.appointmentId ?? null,
      barber: barberFor(parent?.appointmentId ?? null),
      customer: customer?.fullName ?? null,
      mobileMasked: customer === undefined ? null : maskMobile(customer.mobile),
      method: parent?.method ?? null,
      status: refund.status,
      amountPaise: refund.amountPaise,
      providerRef: refund.providerRefundId,
      note: refund.reason,
    });
  }

  for (const expense of expenses.data) {
    csvRows.push({
      type: "expense",
      occurredAt: expense.spentAt,
      appointmentId: null,
      barber: null,
      customer: null,
      mobileMasked: null,
      method: expense.category,
      status: "recorded",
      amountPaise: expense.amountPaise,
      providerRef: null,
      note: expense.note,
    });
  }

  csvRows.sort(
    (left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) ||
      left.type.localeCompare(right.type) ||
      (left.providerRef ?? "").localeCompare(right.providerRef ?? ""),
  );

  // Fail closed like the mobile reveal: a CSV that was downloaded but not
  // audited is never handed out.
  const audited = await insertAuditLog({
    action: "money.export.csv",
    entityTable: "money_export",
    entityId: `${from}_${to}`,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    after: { from, to, rowCount: csvRows.length },
  });

  if (audited.status === "error") {
    return unavailable();
  }

  return ok({
    csv: buildMoneyCsv(csvRows),
    filename: moneyCsvFilename(from, to),
    rowCount: csvRows.length,
  });
}

export async function loadPaymentHistory(
  actor: MoneyActor,
  page: number,
): Promise<ServiceResult<{ payments: MoneyPaymentView[]; hasMore: boolean }>> {
  if (!canViewMoney(actor.role)) return forbidden("Your role cannot open the Money area.");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return validation("Invalid page.");
  const result = await listPaymentHistory(page);
  if (result.status === "error") return unavailable();
  return ok({
    hasMore: result.data.hasMore,
    payments: result.data.rows.map(({ payment, customerName, mobile, barberName }) => ({
      id: payment.id,
      appointmentId: payment.appointmentId,
      occurredAt: occurredAtOf(payment),
      customerName,
      mobileMasked: mobile ? maskMobile(mobile) : null,
      barberName,
      method: payment.method,
      status: payment.status,
      purpose: payment.purpose,
      amountPaise: payment.amountPaise,
      collectedBy: payment.collectedBy,
      providerRef: payment.providerPaymentId ?? payment.providerOrderId,
      providerStatus: payment.providerStatus,
    })),
  });
}
