import { isCalendarDate } from "./manage";
import { can } from "./permissions";
import type { StaffRole } from "./roles";
import { maskMobile } from "./today";

/**
 * Pure rules for the Automations admin area (docs/SPEC.md §2 rule 9, §7, §8,
 * §10; docs/UX-JOURNEYS.md §6.4).
 *
 * No database, network or framework imports: the role check, the catalogue
 * grouping, the timing bounds, the log filters and the masking live here so
 * every branch is unit testable. The server actions and services resolve the
 * facts (who is signed in, which rule, what the form said) and apply these
 * rules.
 *
 * Personal data: the delivery log never carries a raw recipient. Masking is a
 * pure function here so both the data layer and its tests use the same rule.
 */

// ---------------------------------------------------------------------------
// Role matrix
// ---------------------------------------------------------------------------

/**
 * Automations are owner-only (docs/SPEC.md §10, UX §6.0/§6.4). The page guard
 * enforces the area; the service re-checks this before every read and write,
 * and row-level security only lets the owner touch the automation tables.
 */
export function canManageAutomations(role: StaffRole): boolean {
  return can(role, "automations.view");
}

// ---------------------------------------------------------------------------
// Catalogue grouping
// ---------------------------------------------------------------------------

/** Groups in the order the Automations screen shows them (SPEC §7). */
export const AUTOMATION_GROUPS = ["booking", "money", "retention", "operations", "other"] as const;

export type AutomationGroup = (typeof AUTOMATION_GROUPS)[number];

/** The rule-list filter: every rule, one group, or rules with a failed last send. */
export const AUTOMATION_GROUP_FILTERS = ["all", ...AUTOMATION_GROUPS, "failures"] as const;

export type AutomationGroupFilter = (typeof AUTOMATION_GROUP_FILTERS)[number];

/** A1-A26 number from a rule code such as `a2_day_before_reminder`; null otherwise. */
export function automationNumber(code: string): number | null {
  const match = /^a(\d{1,2})(?:_|$)/i.exec(code.trim());

  if (match === null) {
    return null;
  }

  const value = Number(match[1]);

  return Number.isInteger(value) && value >= 1 && value <= 26 ? value : null;
}

/**
 * SPEC §7 grouping: booking and front desk (A1-A11), money (A12-A14),
 * retention and marketing (A15-A21), operations (A22-A26). Codes that are not
 * part of the catalogue (for example the synthetic demo seed rules) are
 * "other", never forced into a real group.
 */
export function automationGroup(code: string): AutomationGroup {
  const number = automationNumber(code);

  if (number === null) {
    return "other";
  }

  if (number <= 11) {
    return "booking";
  }

  if (number <= 14) {
    return "money";
  }

  if (number <= 21) {
    return "retention";
  }

  return "operations";
}

/** Short catalogue label such as "A2" for a rule code; the code itself otherwise. */
export function automationCodeLabel(code: string): string {
  const number = automationNumber(code);

  return number === null ? code : `A${number}`;
}

/** A repeated query parameter arrives as an array; the first value wins. */
export function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

/** Validates the `group` query parameter, defaulting to "all". */
export function parseAutomationGroup(value: string | string[] | undefined): AutomationGroupFilter {
  const text = firstParam(value);

  return (AUTOMATION_GROUP_FILTERS as readonly string[]).includes(text)
    ? (text as AutomationGroupFilter)
    : "all";
}

/**
 * Rules that need the customer's marketing opt-in. A conservative reading of
 * SPEC §7 and the cost table: review request (A15), rebooking (A17), win-back
 * (A18), birthday/festival (A19) and referral (A21). A16 alerts the owner,
 * A20 is a loyalty service message.
 */
export function isMarketingRule(code: string): boolean {
  const number = automationNumber(code);

  return number !== null && [15, 17, 18, 19, 21].includes(number);
}

/** A1-A3: turning these off stops booking messages, so the switch asks first. */
export function isCriticalRule(code: string): boolean {
  const number = automationNumber(code);

  return number !== null && number <= 3;
}

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

/**
 * Editable timing bounds in minutes, relative to the rule's event:
 * reminders may be 5 minutes to 7 days before, the late alert 0 to 2 hours
 * after the start, the staff schedule up to 4 hours before opening. Rules with
 * no time component (on-event triggers) return null and are not editable.
 */
export function timingBoundsForRule(code: string): { min: number; max: number } | null {
  const value = code.trim().toLowerCase();

  if (value.startsWith("a2_") || value.startsWith("a3_")) {
    return { min: -10_080, max: -5 };
  }

  if (value.startsWith("a7_")) {
    return { min: 0, max: 120 };
  }

  if (value.startsWith("a22_")) {
    return { min: -240, max: -5 };
  }

  return null;
}

export type TimingDescription =
  { kind: "event" } | { kind: "before"; minutes: number } | { kind: "after"; minutes: number };

/**
 * A stored offset as readable timing. Negative is before the event, positive
 * after, zero/null means the rule runs on its event with no timing.
 */
export function describeTimingOffset(offset: number | null | undefined): TimingDescription {
  if (offset === null || offset === undefined || !Number.isFinite(offset) || offset === 0) {
    return { kind: "event" };
  }

  return offset < 0 ? { kind: "before", minutes: -offset } : { kind: "after", minutes: offset };
}

export type OffsetUnit = "days" | "hours" | "minutes";

/** Splits minutes into the largest whole unit ("1440" -> 1 day), for display. */
export function splitOffset(minutes: number): { value: number; unit: OffsetUnit } {
  const whole = Math.max(0, Math.round(minutes));

  if (whole > 0 && whole % 1440 === 0) {
    return { value: whole / 1440, unit: "days" };
  }

  if (whole > 0 && whole % 60 === 0) {
    return { value: whole / 60, unit: "hours" };
  }

  return { value: whole, unit: "minutes" };
}

// ---------------------------------------------------------------------------
// Delivery log
// ---------------------------------------------------------------------------

/** Rows each log section shows per request. */
export const DELIVERY_LOG_LIMIT = 50;
export const FAILED_MESSAGE_LIMIT = 25;

/** Delivery-event statuses the worker writes; the log filter offers these. */
export const LOG_STATUSES = ["sent", "failed", "skipped", "unknown"] as const;

export type LogStatus = (typeof LOG_STATUSES)[number];

export function isLogStatus(value: unknown): value is LogStatus {
  return typeof value === "string" && (LOG_STATUSES as readonly string[]).includes(value);
}

export interface AutomationLogFilters {
  /** Rule code, or "" for every rule. */
  rule: string;
  /** One of LOG_STATUSES, or "" for every status. */
  status: string;
  /** Shop-local YYYY-MM-DD, or "". */
  from: string;
  /** Shop-local YYYY-MM-DD, or "". */
  to: string;
}

export const EMPTY_LOG_FILTERS: AutomationLogFilters = { rule: "", status: "", from: "", to: "" };

/** Rule codes are stable slugs; reject anything that could change a LIKE filter. */
const RULE_CODE_PATTERN = /^[a-z0-9_]{1,80}$/;

/**
 * Normalises the delivery-log query parameters. Invalid values are dropped
 * (the log shows everything rather than guessing), never passed to the query.
 */
export function parseLogFilters(input: {
  rule?: string | string[];
  status?: string | string[];
  from?: string | string[];
  to?: string | string[];
}): AutomationLogFilters {
  const rule = firstParam(input.rule).trim().toLowerCase();
  const status = firstParam(input.status).trim().toLowerCase();
  const from = firstParam(input.from).trim();
  const to = firstParam(input.to).trim();

  return {
    rule: RULE_CODE_PATTERN.test(rule) ? rule : "",
    status: isLogStatus(status) ? status : "",
    from: isCalendarDate(from) ? from : "",
    to: isCalendarDate(to) ? to : "",
  };
}

export function hasLogFilters(filters: AutomationLogFilters): boolean {
  return filters.rule !== "" || filters.status !== "" || filters.from !== "" || filters.to !== "";
}

/**
 * The machine-readable first token of a stored failure reason, for display.
 * Full error text can echo provider request details, so the page never gets
 * more than a short code-like word.
 */
export function safeErrorCode(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const first = value.trim().split(/[\s:;]/)[0] ?? "";

  return /^[a-zA-Z0-9_.-]{1,40}$/.test(first) ? first : null;
}

/** The rule code is the first segment of every outbox dedupe key. */
export function ruleCodeFromDedupeKey(key: string): string | null {
  const code = key.split(":")[0]?.trim() ?? "";

  return code === "" ? null : code;
}

const EMAIL_PATTERN = /^([^@\s]+)@(.+)$/;

/**
 * Masks a recipient for the delivery log: a mobile keeps the +91 prefix and the
 * last four digits, an email keeps one letter of the local part and the domain.
 * Never returns the raw value.
 */
export function maskRecipient(recipient: string): string {
  const text = recipient.trim();

  if (text === "") {
    return "•••••";
  }

  const email = EMAIL_PATTERN.exec(text);

  if (email !== null) {
    return `${(email[1] ?? "").slice(0, 1)}•••@${email[2] ?? ""}`;
  }

  return maskMobile(text);
}

// ---------------------------------------------------------------------------
// Template preview samples
// ---------------------------------------------------------------------------

/**
 * Clearly fake values for the preview and the test send, keyed by the template
 * variable names. Unknown variables keep their own bracketed name, so a
 * preview never invents a customer value.
 */
const SAMPLE_VALUES: Record<string, string> = {
  customer_name: "Sample Customer",
  staff_name: "Sample Barber",
  appointment_time: "Wed 09 Dec 2026 at 10:00",
  services: "Haircut",
  amount: "₹200.00",
  manage_url: "https://example.invalid/manage/sample",
  calendar_line: "Calendar file attached.",
  map_url: "https://example.invalid/map",
  change_summary: "Your appointment moved to Wed 09 Dec at 11:00.",
  offer_time: "Wed 09 Dec at 12:00",
  claim_deadline: "Wed 09 Dec at 12:15",
  claim_minutes: "15",
  shop_phone: "[shop phone]",
  minutes_late: "10",
  ticket: "Q-01",
  absence_period: "today 10:00-12:00",
  affected_count: "2",
  unresolved_lines: "1 appointment needs attention",
  schedule_date: "Wed 09 Dec",
  appointment_count: "4",
  schedule_lines: "10:00 Haircut; 11:00 Beard trim",
  payment_id: "pay_sample",
  refund_id: "rfnd_sample",
  refund_status: "processed",
};

export function sampleTemplateValues(names: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};

  for (const name of names) {
    values[name] = SAMPLE_VALUES[name] ?? `[${name}]`;
  }

  return values;
}
