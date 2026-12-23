import { isDayKey } from "@/lib/domain/reconcile";

import { firstSearchParam } from "./search-params";
import { dayWindow, SHOP_TIME_ZONE } from "./today";

/**
 * Pure rules for the Audit log admin area (Phase 6 T8, docs/SPEC.md §2 rule 8,
 * §10; docs/UX-JOURNEYS.md §6.7).
 *
 * No database, network or framework imports: the filter mapping, the shop-day
 * window, pagination and the safe summary of a stored audit row live here so
 * every branch is unit testable.
 *
 * Personal data: `before`/`after` payloads can contain names, mobiles, notes
 * and message bodies. The summary only reads an allowlist of non-personal
 * fields, and every string is re-checked (length, digits, no email or URL) so a
 * token or a full mobile can never reach the page even if a future action
 * stores one under a safe-looking key.
 */

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** Rows per page: a phone-friendly list that still covers a busy day. */
export const AUDIT_PAGE_SIZE = 25;

/** A page number beyond this is treated as page 1. */
export const MAX_AUDIT_PAGE = 10_000;

/** Actor groups offered by the filter, in display order. */
export const AUDIT_ACTOR_FILTERS = [
  "owner",
  "receptionist",
  "barber",
  "system",
  "customer",
] as const;

export type AuditActorFilter = (typeof AUDIT_ACTOR_FILTERS)[number];

/**
 * The stored `actor_role` values each group covers. The app writes
 * `staff_<role>` for staff, `system` for automations and jobs, and a token or
 * session name for customer-driven changes.
 */
export const AUDIT_ACTOR_VALUES: Record<AuditActorFilter, readonly string[]> = {
  owner: ["staff_owner"],
  receptionist: ["staff_receptionist"],
  barber: ["staff_barber"],
  system: ["system", "job_runner"],
  customer: ["customer_session", "manage_token", "customer_claim_token"],
};

export function isAuditActorFilter(value: unknown): value is AuditActorFilter {
  return typeof value === "string" && (AUDIT_ACTOR_FILTERS as readonly string[]).includes(value);
}

/** Action prefixes are stable dotted slugs; anything wildcard-like is rejected. */
export const AUDIT_ACTION_PREFIX_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,79}$/;

/** Entity tables are snake_case database names. */
export const AUDIT_ENTITY_PATTERN = /^[a-z][a-z0-9_]{0,59}$/;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAuditStaffId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export interface AuditFilters {
  /** Actor group, or "" for every actor. */
  actor: AuditActorFilter | "";
  /** One staff id, or "" for every staff member. */
  staffId: string;
  /** Action prefix, or "". */
  action: string;
  /** Entity table, or "". */
  entity: string;
  /** Shop-local first day (inclusive), or "". */
  from: string;
  /** Shop-local last day (inclusive), or "". */
  to: string;
  page: number;
  /** `order`: From is after To, so the date filter is not applied. */
  rangeProblem: "order" | null;
}

export interface AuditFilterInput {
  actor?: string | string[];
  staff?: string | string[];
  action?: string | string[];
  entity?: string | string[];
  from?: string | string[];
  to?: string | string[];
  page?: string | string[];
}

/** Page from the URL; anything invalid or out of range becomes page 1. */
export function parseAuditPage(raw: string | string[] | undefined): number {
  const value = firstSearchParam(raw);

  if (!/^\d{1,5}$/.test(value)) {
    return 1;
  }

  const page = Number(value);

  return Number.isInteger(page) && page >= 1 && page <= MAX_AUDIT_PAGE ? page : 1;
}

/**
 * Normalises the query parameters. Invalid values are dropped - the log shows
 * everything rather than guessing - and never reach the query. An inverted
 * date range is reported and not applied.
 */
export function parseAuditFilters(input: AuditFilterInput): AuditFilters {
  const actor = firstSearchParam(input.actor).trim().toLowerCase();
  const staffId = firstSearchParam(input.staff).trim();
  const action = firstSearchParam(input.action).trim().toLowerCase();
  const entity = firstSearchParam(input.entity).trim().toLowerCase();
  const from = firstSearchParam(input.from).trim();
  const to = firstSearchParam(input.to).trim();
  const validFrom = isDayKey(from) ? from : "";
  const validTo = isDayKey(to) ? to : "";

  return {
    actor: isAuditActorFilter(actor) ? actor : "",
    staffId: isAuditStaffId(staffId) ? staffId : "",
    action: AUDIT_ACTION_PREFIX_PATTERN.test(action) ? action : "",
    entity: AUDIT_ENTITY_PATTERN.test(entity) ? entity : "",
    from: validFrom,
    to: validTo,
    page: parseAuditPage(input.page),
    rangeProblem: validFrom !== "" && validTo !== "" && validFrom > validTo ? "order" : null,
  };
}

export function hasAuditFilters(filters: AuditFilters): boolean {
  return (
    filters.actor !== "" ||
    filters.staffId !== "" ||
    filters.action !== "" ||
    filters.entity !== "" ||
    filters.from !== "" ||
    filters.to !== ""
  );
}

export interface AuditWindow {
  /** UTC ISO instant of the first included day's local midnight. */
  startsAt: string | null;
  /** UTC ISO instant of the day after `to`, local midnight (exclusive). */
  endsAt: string | null;
}

/** The UTC window of the shop-local date filter (Asia/Kolkata days). */
export function auditWindow(filters: AuditFilters): AuditWindow {
  if (filters.rangeProblem !== null) {
    return { startsAt: null, endsAt: null };
  }

  return {
    startsAt: filters.from === "" ? null : (dayWindow(filters.from, SHOP_TIME_ZONE)?.startsAt ?? null),
    endsAt: filters.to === "" ? null : (dayWindow(filters.to, SHOP_TIME_ZONE)?.endsAt ?? null),
  };
}

/** A list URL that keeps the filters and drops page=1. */
export function auditListHref(filters: AuditFilters, page: number): string {
  const params = new URLSearchParams();

  if (filters.actor !== "") {
    params.set("actor", filters.actor);
  }

  if (filters.staffId !== "") {
    params.set("staff", filters.staffId);
  }

  if (filters.action !== "") {
    params.set("action", filters.action);
  }

  if (filters.entity !== "") {
    params.set("entity", filters.entity);
  }

  if (filters.from !== "") {
    params.set("from", filters.from);
  }

  if (filters.to !== "") {
    params.set("to", filters.to);
  }

  if (page > 1) {
    params.set("page", String(page));
  }

  const search = params.toString();

  return search === "" ? "/admin/audit" : `/admin/audit?${search}`;
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

export interface AuditPageInfo {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  /** 1-based first item on this page; 0 when there are no rows at all. */
  from: number;
  /** 1-based last item on this page. */
  to: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

/** Pagination display values. A page past the end keeps its number honestly. */
export function auditPageInfo(
  total: number,
  page: number,
  pageSize: number = AUDIT_PAGE_SIZE,
): AuditPageInfo {
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;
  const pageCount = Math.max(1, Math.ceil(safeTotal / pageSize));

  return {
    page,
    pageSize,
    total: safeTotal,
    pageCount,
    from: safeTotal === 0 || page > pageCount ? 0 : (page - 1) * pageSize + 1,
    to: safeTotal === 0 ? 0 : Math.min(safeTotal, page * pageSize),
    hasPrevious: page > 1,
    hasNext: page < pageCount,
  };
}

// ---------------------------------------------------------------------------
// Safe summary of a stored row
// ---------------------------------------------------------------------------

/** The only payload fields the page may show, with how to render them. */
export const AUDIT_FIELD_KINDS = {
  status: "text",
  action: "action",
  amountPaise: "money",
  pricePaise: "money",
  depositPaise: "money",
  rowCount: "number",
  durationMinutes: "number",
  offsetMinutes: "number",
  notesLength: "number",
  affected: "number",
  offered: "number",
  unresolved: "number",
  ownerAlerts: "number",
  maxRedemptions: "number",
  isActive: "boolean",
  isEnabled: "boolean",
  isPublished: "boolean",
  isBookable: "boolean",
  consentBookingMessages: "boolean",
  day: "date",
  date: "date",
  from: "date",
  to: "date",
  holidayDate: "date",
  opensAt: "time",
  closesAt: "time",
} as const;

export type AuditFieldKey = keyof typeof AUDIT_FIELD_KINDS;

export type AuditDetailKind =
  | "text"
  | "action"
  | "money"
  | "number"
  | "boolean"
  | "date"
  | "time"
  | "statusTransition";

export interface AuditDetail {
  key: AuditFieldKey;
  kind: AuditDetailKind;
  /** A safe scalar, already type-checked; never an object or free text. */
  value: string | number | boolean;
  /** Previous value for a status transition. */
  previous?: string;
}

/** Actions an appointment or queue row may record; anything else is dropped. */
const KNOWN_ROW_ACTIONS = new Set([
  "check_in",
  "start",
  "complete",
  "no_show",
  "call_next",
  "remove",
]);

/** At most this many details per row: a summary, not a data dump. */
export const MAX_AUDIT_DETAILS = 6;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();

  if (text.length === 0 || text.length > 40 || !/^[a-z][a-z0-9_]{0,29}$/.test(text)) {
    return null;
  }

  // Defence in depth: a mobile has 10+ digits, an email or token has @ or a dot.
  if ((text.match(/\d/g) ?? []).length >= 10 || text.includes("@") || text.includes(".")) {
    return null;
  }

  return text;
}

function safeScalar(
  raw: unknown,
  kind: (typeof AUDIT_FIELD_KINDS)[AuditFieldKey],
): string | number | boolean | null {
  switch (kind) {
    case "text":
      return safeText(raw);
    case "action":
      return typeof raw === "string" && KNOWN_ROW_ACTIONS.has(raw) ? raw : null;
    case "money":
      return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
    case "number":
      return typeof raw === "number" && Number.isSafeInteger(raw) ? raw : null;
    case "boolean":
      return typeof raw === "boolean" ? raw : null;
    case "date":
      return typeof raw === "string" && isDayKey(raw) ? raw : null;
    case "time":
      return typeof raw === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : null;
  }
}

/**
 * The safe details of one stored audit row.
 *
 * Reads only `AUDIT_FIELD_KINDS` keys; everything else (names, mobiles, notes,
 * message bodies, tokens, ids, URLs, IPs) is ignored. A status change is shown
 * as one transition. At most `MAX_AUDIT_DETAILS` entries.
 */
export function auditDetails(before: unknown, after: unknown): AuditDetail[] {
  const beforeRow = asRecord(before);
  const afterRow = asRecord(after);
  const details: AuditDetail[] = [];
  const seen = new Set<string>();

  const previousStatus = safeScalar(beforeRow?.status, "text");
  const nextStatus = safeScalar(afterRow?.status, "text");

  if (
    typeof previousStatus === "string" &&
    typeof nextStatus === "string" &&
    previousStatus !== nextStatus
  ) {
    details.push({
      key: "status",
      kind: "statusTransition",
      value: nextStatus,
      previous: previousStatus,
    });
    seen.add("status");
  }

  for (const source of [afterRow, beforeRow]) {
    if (source === null) {
      continue;
    }

    for (const [rawKey, rawValue] of Object.entries(source)) {
      if (details.length >= MAX_AUDIT_DETAILS) {
        return details;
      }

      if (seen.has(rawKey) || !Object.hasOwn(AUDIT_FIELD_KINDS, rawKey)) {
        continue;
      }

      const key = rawKey as AuditFieldKey;
      const value = safeScalar(rawValue, AUDIT_FIELD_KINDS[key]);

      if (value === null) {
        continue;
      }

      seen.add(key);
      details.push({ key, kind: AUDIT_FIELD_KINDS[key], value });
    }
  }

  return details;
}
