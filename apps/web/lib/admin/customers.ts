import { LOGIN_PATTERN } from "@/lib/customer-account";
import { can } from "./permissions";
import type { StaffRole } from "./roles";
import { firstSearchParam } from "./search-params";
import { maskMobile } from "./today";

/**
 * Pure rules for the Customers admin area (docs/SPEC.md §10,
 * docs/UX-JOURNEYS.md §6.3).
 *
 * No database, network or framework imports: the role matrix, the search
 * mapping, pagination and consent flags live here so every branch is unit
 * testable. The server actions and services resolve the facts (who is signed
 * in, what was searched) and apply these rules.
 *
 * Personal data: the raw mobile never leaves the server by default. Lists
 * always show the mask; the detail page can reveal it only through an audited
 * front-desk action (lib/server/admin-customers.ts).
 */

/** Page size for the customer list: small enough for a phone, honest pagination. */
export const CUSTOMERS_PAGE_SIZE = 20;

/** The search box is capped so a pasted wall of text cannot reach the query. */
export const MAX_CUSTOMER_SEARCH_LENGTH = 80;

/** Style notes are internal free text; the column is `customers.notes`. */
export const MAX_CUSTOMER_NOTE_LENGTH = 2000;

/** A page number beyond this is treated as page 1. */
export const MAX_CUSTOMER_PAGE = 10_000;

/** Minimum digits before a mobile search is attempted (2 digits match too much). */
export const MIN_MOBILE_SEARCH_DIGITS = 3;

// ---------------------------------------------------------------------------
// Role matrix
// ---------------------------------------------------------------------------

/**
 * Owner and receptionist browse customers; a barber may not open the area
 * (docs/SPEC.md §10: barber = own schedule and status; UX §6.3: "barber
 * denied"). Row-level security still limits any barber-visible customer row to
 * customers of their own appointments (`customers_barber_select`), and the
 * service re-checks this function before reading anything.
 */
export function canBrowseCustomers(role: StaffRole): boolean {
  return can(role, "customers.view");
}

/**
 * Only the owner edits the customer record: `customers` RLS allows updates to
 * the owner (and the customer themselves), never to the receptionist. The
 * receptionist still reads the note.
 */
export function canEditCustomerNotes(role: StaffRole): boolean {
  return can(role, "customers.edit_note");
}

/** Revealing the full mobile is front-desk work (owner or receptionist), audited. */
export function canRevealCustomerMobile(role: StaffRole): boolean {
  return can(role, "customers.reveal_mobile");
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** The query exactly as typed, trimmed and capped, for the input and page links. */
export function cleanCustomerQuery(raw: string | null | undefined): string {
  return (raw ?? "").trim().slice(0, MAX_CUSTOMER_SEARCH_LENGTH);
}

/**
 * Characters that could change a PostgREST `or` filter or act as LIKE
 * wildcards are replaced by spaces. Letters of any script are kept, so Tamil
 * names survive; the result is trimmed and capped.
 */
export function toSearchTerm(query: string): string {
  return query
    .replace(/[%_\\,()*"':;<>[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

/** Digits from a query, for matching the canonical `+91XXXXXXXXXX` mobile. */
export function mobileDigits(query: string): string {
  return query.replace(/\D/g, "").slice(0, 15);
}

export type CustomerSearchPlan =
  | { kind: "all"; query: "" }
  | { kind: "filter"; query: string; filter: string }
  /** The query had nothing searchable (for example only punctuation). */
  | { kind: "none"; query: string };

/**
 * Maps typed text to one PostgREST `or` filter: the name is matched as typed
 * and, when there are enough digits, the stored mobile is matched by digits
 * (`+91 98765 43210`, `9876543210` and `43210` all find the same customer).
 */
export function planCustomerSearch(raw: string | null | undefined): CustomerSearchPlan {
  const query = cleanCustomerQuery(raw);

  if (query === "") {
    return { kind: "all", query: "" };
  }

  if (query.startsWith("@") && new RegExp(LOGIN_PATTERN).test(query.slice(1))) {
    return { kind: "filter", query, filter: "login_id.eq." + query.slice(1).toLowerCase() };
  }
  const term = toSearchTerm(query);
  const digits = mobileDigits(query);
  const clauses: string[] = [];

  if (term !== "") {
    clauses.push(`full_name.ilike.%${term}%`);
  }

  if (digits.length >= MIN_MOBILE_SEARCH_DIGITS) {
    clauses.push(`mobile.ilike.%${digits}%`);
  }

  if (clauses.length === 0) {
    return { kind: "none", query };
  }

  return { kind: "filter", query, filter: clauses.join(",") };
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

/** Page from the URL; anything invalid or out of range becomes page 1. */
export function parseCustomerPage(raw: string | string[] | undefined): number {
  const value = firstSearchParam(raw);

  if (!/^\d{1,5}$/.test(value)) {
    return 1;
  }

  const page = Number(value);

  return Number.isInteger(page) && page >= 1 && page <= MAX_CUSTOMER_PAGE ? page : 1;
}

export interface CustomerPageInfo {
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
export function customerPageInfo(
  total: number,
  page: number,
  pageSize: number = CUSTOMERS_PAGE_SIZE,
): CustomerPageInfo {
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

/** A list URL that keeps the search text and drops page=1. */
export function customerListHref(query: string, page: number): string {
  const params = new URLSearchParams();
  const cleaned = cleanCustomerQuery(query);

  if (cleaned !== "") {
    params.set("q", cleaned);
  }

  if (page > 1) {
    params.set("page", String(page));
  }

  const search = params.toString();

  return search === "" ? "/admin/customers" : `/admin/customers?${search}`;
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/** Always the mask for a list row. */
export function maskCustomerMobile(mobile: string): string {
  return maskMobile(mobile);
}

export interface ConsentFlags {
  booking: boolean;
  marketing: boolean;
}

/** The two consent chips. A missing row means "not granted", never "unknown on". */
export function consentFlags(rows: readonly { type: string; granted: boolean }[]): ConsentFlags {
  return {
    booking: rows.some((row) => row.type === "booking_messages" && row.granted),
    marketing: rows.some((row) => row.type === "marketing_messages" && row.granted),
  };
}
