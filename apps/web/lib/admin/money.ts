import { isDayKey } from "@/lib/domain/reconcile";

import { can } from "./permissions";
import type { StaffRole } from "./roles";

/**
 * Pure rules for the Money admin area (docs/SPEC.md §10,
 * docs/UX-JOURNEYS.md §6.5).
 *
 * No database, network or framework imports: the capability matrix, the tab
 * list, the date-range parsing and the commission arithmetic live here so
 * every branch is unit testable. The server actions and services resolve the
 * facts (who is signed in, what the form said) and apply these rules.
 *
 * Money is always integer paise. The rupee text of a form is converted by a
 * Zod schema on the server; the browser never sends a stored amount.
 */

// ---------------------------------------------------------------------------
// Role matrix
// ---------------------------------------------------------------------------

/**
 * Owner and receptionist open the Money area; a barber is denied by the area
 * guard (docs/UX-JOURNEYS.md §6.0). Row-level security still limits what each
 * role can read.
 */
export function canViewMoney(role: StaffRole): boolean {
  return can(role, "money.view");
}

/**
 * Commission is pay data: owner only (UX §6.5 "receptionist sees payments but
 * not commission").
 */
export function canViewCommission(role: StaffRole): boolean {
  return can(role, "money.commission_view");
}

/**
 * Expenses are financial records the owner owns. The `expenses` row-level
 * security policy allows the owner only (supabase/migrations/
 * 20261209090700_rls_policies.sql) and UX §6.5 keeps them off the
 * receptionist's screen.
 */
export function canViewExpenses(role: StaffRole): boolean {
  return can(role, "money.expenses_view");
}

/**
 * Recording an expense follows reading them: owner only.
 *
 * Open question: the T6 brief lists expense entry for the receptionist, but
 * UX §6.5 says the receptionist does not see expenses and the `expenses`
 * row-level security policy is owner-only. Until the owner decides, the
 * stricter rule wins and the receptionist gets no form (reported, not guessed).
 */
export function canCreateExpense(role: StaffRole): boolean {
  return can(role, "money.expense_create");
}

/** CSV export covers what the role may see; expense rows are owner-only. */
export function canExportMoney(role: StaffRole): boolean {
  return can(role, "money.export");
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

export const MONEY_TABS = [
  "payments",
  "refunds",
  "cashup",
  "expenses",
  "commission",
  "export",
] as const;

export type MoneyTab = (typeof MONEY_TABS)[number];

export function isMoneyTab(value: unknown): value is MoneyTab {
  return typeof value === "string" && (MONEY_TABS as readonly string[]).includes(value);
}

export function canOpenMoneyTab(role: StaffRole, tab: MoneyTab): boolean {
  switch (tab) {
    case "payments":
    case "refunds":
    case "cashup":
    case "export":
      return canViewMoney(role);
    case "expenses":
      return canViewExpenses(role);
    case "commission":
      return canViewCommission(role);
  }
}

/** The tabs a role may open, in wireframe order. */
export function moneyTabsForRole(role: StaffRole): MoneyTab[] {
  return MONEY_TABS.filter((tab) => canOpenMoneyTab(role, tab));
}

/** A repeated query parameter arrives as an array; the first value wins. */
export function firstSearchParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

/**
 * The active tab from the URL. An unknown tab, or one the role may not open,
 * falls back to the role's first tab - the service still re-checks the role.
 */
export function parseMoneyTab(raw: string | string[] | undefined, role: StaffRole): MoneyTab {
  const value = firstSearchParam(raw);

  if (isMoneyTab(value) && canOpenMoneyTab(role, value)) {
    return value;
  }

  return moneyTabsForRole(role)[0] ?? "payments";
}

// ---------------------------------------------------------------------------
// Dates and ranges (shop time, Asia/Kolkata)
// ---------------------------------------------------------------------------

/** One day view is capped at a year so a URL cannot ask for a decade of rows. */
export const MAX_MONEY_RANGE_DAYS = 366;

/** The day from the URL, or today; `invalid` is true when the text was not a date. */
export function parseMoneyDay(
  raw: string | string[] | undefined,
  today: string,
): { day: string; invalid: boolean } {
  const value = firstSearchParam(raw);

  if (value === "") {
    return { day: today, invalid: false };
  }

  return isDayKey(value) ? { day: value, invalid: false } : { day: today, invalid: true };
}

/** Inclusive number of calendar days in [from, to], or null for invalid dates. */
export function rangeDays(from: string, to: string): number | null {
  if (!isDayKey(from) || !isDayKey(to) || from > to) {
    return null;
  }

  const [fromYear = 0, fromMonth = 0, fromDay = 0] = from.split("-").map(Number);
  const [toYear = 0, toMonth = 0, toDay = 0] = to.split("-").map(Number);
  const span = Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay);

  return Math.floor(span / 86_400_000) + 1;
}

export interface MoneyRange {
  from: string;
  to: string;
  /** `order`: From is after To. `tooLong`: more than MAX_MONEY_RANGE_DAYS. */
  problem: "order" | "tooLong" | null;
}

/**
 * The day range from the URL, defaulting both ends to today. An invalid range
 * is reported (`problem`) and clamped to today so no query runs on a guess.
 */
export function parseMoneyRange(
  fromRaw: string | string[] | undefined,
  toRaw: string | string[] | undefined,
  today: string,
): MoneyRange {
  const rawFrom = firstSearchParam(fromRaw);
  const rawTo = firstSearchParam(toRaw);
  const from = isDayKey(rawFrom) ? rawFrom : today;
  const to = isDayKey(rawTo) ? rawTo : today;

  if (from > to) {
    return { from: today, to: today, problem: "order" };
  }

  const days = rangeDays(from, to);

  if (days === null || days > MAX_MONEY_RANGE_DAYS) {
    return { from: today, to: today, problem: "tooLong" };
  }

  return { from, to, problem: null };
}

// ---------------------------------------------------------------------------
// Commission
// ---------------------------------------------------------------------------

/**
 * One stored commission rule. `staff_id` and `service_id` are nullable: a
 * null side means the rule applies to every barber or every service.
 */
export interface CommissionRule {
  id: string;
  staffId: string | null;
  serviceId: string | null;
  /** numeric(5,2) from the database: a number or its text form. */
  commissionPercent: number | string;
  /** YYYY-MM-DD, inclusive. */
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
}

/** One completed service line of the period, in paise. */
export interface CommissionLine {
  appointmentId: string;
  staffId: string;
  serviceId: string | null;
  serviceName: string;
  /** Shop-local day of the appointment start (YYYY-MM-DD). */
  day: string;
  amountPaise: number;
}

export interface CommissionStaffTotal {
  staffId: string;
  basePaise: number;
  commissionPaise: number;
  lines: number;
  /** Lines no active rule matched: commission is 0 for them, never guessed. */
  linesWithoutRule: number;
}

export interface CommissionSummary {
  rows: CommissionStaffTotal[];
  totalBasePaise: number;
  totalCommissionPaise: number;
  linesWithoutRule: number;
}

/**
 * The percentage as integer basis points (40.5 -> 4050). A malformed value is
 * 0, and the database's 0..100 check still applies.
 */
export function percentToBasisPoints(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.round(Math.min(100, Math.max(0, parsed)) * 100);
}

/**
 * Commission for an amount: `base * basisPoints / 10000`, rounded half up
 * with integer arithmetic only.
 */
export function commissionPaise(basePaise: number, basisPoints: number): number {
  const base = Number.isFinite(basePaise) ? Math.max(0, Math.floor(basePaise)) : 0;
  const points = Number.isFinite(basisPoints) ? Math.max(0, Math.floor(basisPoints)) : 0;

  return Math.floor((base * points + 5_000) / 10_000);
}

function matchesRule(
  rule: CommissionRule,
  staffId: string,
  serviceId: string | null,
  day: string,
): boolean {
  return (
    rule.isActive &&
    (rule.staffId === null || rule.staffId === staffId) &&
    (rule.serviceId === null || rule.serviceId === serviceId) &&
    rule.effectiveFrom <= day &&
    (rule.effectiveTo === null || rule.effectiveTo >= day)
  );
}

/** Staff+service (2) beats staff-only or service-only (1), which beats global (0). */
function specificity(rule: CommissionRule): number {
  return (rule.staffId === null ? 0 : 2) + (rule.serviceId === null ? 0 : 1);
}

/**
 * The rule that applies to one service line: the most specific active rule
 * effective on that day; among equally specific rules the latest
 * `effective_from` wins (ties broken by id for determinism). This precedence
 * is an assumption because the schema does not state one; it is reported in
 * the Money area's notes rather than invented silently.
 */
export function ruleForLine(
  rules: readonly CommissionRule[],
  staffId: string,
  serviceId: string | null,
  day: string,
): CommissionRule | null {
  const matching = rules
    .filter((rule) => matchesRule(rule, staffId, serviceId, day))
    .sort(
      (left, right) =>
        specificity(right) - specificity(left) ||
        right.effectiveFrom.localeCompare(left.effectiveFrom) ||
        left.id.localeCompare(right.id),
    );

  return matching[0] ?? null;
}

/**
 * Commission per barber for one period, from completed service lines.
 * Rows are only barbers with at least one line, ordered by commission.
 */
export function summariseCommission(
  rules: readonly CommissionRule[],
  lines: readonly CommissionLine[],
): CommissionSummary {
  const byStaff = new Map<string, CommissionStaffTotal>();

  for (const line of lines) {
    const row = byStaff.get(line.staffId) ?? {
      staffId: line.staffId,
      basePaise: 0,
      commissionPaise: 0,
      lines: 0,
      linesWithoutRule: 0,
    };
    const amount = Number.isFinite(line.amountPaise)
      ? Math.max(0, Math.floor(line.amountPaise))
      : 0;
    const rule = ruleForLine(rules, line.staffId, line.serviceId, line.day);

    row.basePaise += amount;
    row.lines += 1;

    if (rule === null) {
      row.linesWithoutRule += 1;
    } else {
      row.commissionPaise += commissionPaise(amount, percentToBasisPoints(rule.commissionPercent));
    }

    byStaff.set(line.staffId, row);
  }

  const rows = [...byStaff.values()].sort(
    (left, right) =>
      right.commissionPaise - left.commissionPaise || left.staffId.localeCompare(right.staffId),
  );

  return {
    rows,
    totalBasePaise: rows.reduce((sum, row) => sum + row.basePaise, 0),
    totalCommissionPaise: rows.reduce((sum, row) => sum + row.commissionPaise, 0),
    linesWithoutRule: rows.reduce((sum, row) => sum + row.linesWithoutRule, 0),
  };
}
