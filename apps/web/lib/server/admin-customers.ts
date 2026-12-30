import type { AdminStaffIdentity } from "@/lib/admin/access";
import {
  canBrowseCustomers,
  canEditCustomerNotes,
  canRevealCustomerMobile,
  consentFlags,
  CUSTOMERS_PAGE_SIZE,
  customerPageInfo,
  maskCustomerMobile,
  MAX_CUSTOMER_NOTE_LENGTH,
  MAX_CUSTOMER_PAGE,
  planCustomerSearch,
  type CustomerPageInfo,
} from "@/lib/admin/customers";
import {
  findCustomerDetailRow,
  findCustomerMobile,
  findCustomerNote,
  searchCustomerRows,
  updateCustomerNotes,
} from "@/lib/data/admin-customers";
import { insertAuditLog } from "@/lib/data/booking";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { isUuid } from "@/lib/server/validation";

/**
 * Customers services (Phase 6 T4, docs/SPEC.md §10, UX §6.3).
 *
 * Every function takes the actor resolved by `requireAdminArea("customers")`
 * and re-applies the role matrix before touching data - the guard in the page
 * or server action is the entry check, this is the decision. The database
 * enforces the same rules again: RLS gives the owner and receptionist every
 * customer and limits a barber to customers of their own appointments.
 *
 * Personal data: lists only ever carry the masked mobile. The full number is
 * returned by `revealCustomerMobile` alone, after the role check and an audit
 * row. Style notes are internal text on `customers.notes` (no new column).
 */

export type CustomersActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface CustomerListRow {
  id: string;
  loginId: string | null;
  fullName: string;
  /** Always masked; the raw mobile never reaches the list page. */
  mobileMasked: string;
  upcomingCount: number;
  lastVisitAt: string | null;
  noShowCount: number;
  consent: { booking: boolean; marketing: boolean };
}

export interface CustomersList {
  rows: CustomerListRow[];
  /** The cleaned search text, for the input and pagination links. */
  query: string;
  pageInfo: CustomerPageInfo;
  canRevealMobile: boolean;
  canEditNotes: boolean;
}

export interface CustomersListInput {
  query?: string;
  page?: number;
}

/** One page of customers for the list screen. */
export async function loadCustomersList(
  actor: CustomersActor,
  input: CustomersListInput = {},
  now: Date = new Date(),
): Promise<ServiceResult<CustomersList>> {
  if (!canBrowseCustomers(actor.role)) {
    return forbidden();
  }

  const plan = planCustomerSearch(input.query);
  const requestedPage = input.page ?? 1;
  const page =
    Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= MAX_CUSTOMER_PAGE
      ? requestedPage
      : 1;
  const can = {
    canRevealMobile: canRevealCustomerMobile(actor.role),
    canEditNotes: canEditCustomerNotes(actor.role),
  };

  if (plan.kind === "none") {
    return {
      status: "ok",
      data: { rows: [], query: plan.query, pageInfo: customerPageInfo(0, 1), ...can },
    };
  }

  const from = (page - 1) * CUSTOMERS_PAGE_SIZE;
  const result = await searchCustomerRows({
    filter: plan.kind === "filter" ? plan.filter : null,
    from,
    to: from + CUSTOMERS_PAGE_SIZE - 1,
    nowIso: now.toISOString(),
  });

  if (result.status === "error") {
    return unavailable();
  }

  return {
    status: "ok",
    data: {
      rows: result.data.rows.map((row) => ({
        id: row.id,
        loginId: row.loginId,
        fullName: row.fullName,
        mobileMasked: maskCustomerMobile(row.mobile),
        upcomingCount: row.upcomingCount,
        lastVisitAt: row.lastVisitAt,
        noShowCount: row.noShowCount,
        consent: consentFlags(row.consents),
      })),
      query: plan.query,
      pageInfo: customerPageInfo(result.data.total, page),
      ...can,
    },
  };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export interface CustomerAppointment {
  id: string;
  status: string;
  startsAt: string;
  pricePaise: number;
  staffName: string | null;
  services: string[];
}

export interface CustomerConsentState {
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
}

export interface CustomerDetail {
  id: string;
  loginId: string | null;
  fullName: string;
  mobileMasked: string;
  notes: string | null;
  consent: { booking: CustomerConsentState; marketing: CustomerConsentState };
  noShowCount: number;
  lastVisitAt: string | null;
  totalVisits: number;
  upcoming: CustomerAppointment[];
  history: CustomerAppointment[];
  canRevealMobile: boolean;
  canEditNotes: boolean;
}

function consentFor(
  rows: readonly {
    type: string;
    granted: boolean;
    grantedAt: string | null;
    revokedAt: string | null;
  }[],
  type: "booking_messages" | "marketing_messages",
): CustomerConsentState {
  const row = rows.find((consent) => consent.type === type);

  return row === undefined
    ? { granted: false, grantedAt: null, revokedAt: null }
    : { granted: row.granted, grantedAt: row.grantedAt, revokedAt: row.revokedAt };
}

/** One customer with visit history, upcoming bookings, consent and no-shows. */
export async function loadCustomerDetail(
  actor: CustomersActor,
  customerId: string,
  now: Date = new Date(),
): Promise<ServiceResult<CustomerDetail>> {
  if (!canBrowseCustomers(actor.role)) {
    return forbidden();
  }

  if (!isUuid(customerId)) {
    return notFound();
  }

  const result = await findCustomerDetailRow(customerId, now.toISOString());

  if (result.status === "error") {
    return unavailable();
  }

  if (result.data === null) {
    return notFound();
  }

  const row = result.data;

  return {
    status: "ok",
    data: {
      id: row.id,
      loginId: row.loginId,
      fullName: row.fullName,
      mobileMasked: maskCustomerMobile(row.mobile),
      notes: row.notes,
      consent: {
        booking: consentFor(row.consents, "booking_messages"),
        marketing: consentFor(row.consents, "marketing_messages"),
      },
      noShowCount: row.noShowCount,
      lastVisitAt: row.lastVisitAt,
      totalVisits: row.totalVisits,
      upcoming: row.upcoming,
      history: row.history,
      canRevealMobile: canRevealCustomerMobile(actor.role),
      canEditNotes: canEditCustomerNotes(actor.role),
    },
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * The raw mobile, for the front desk only and only after the audit row is
 * written. A failed audit fails the reveal: an unlogged view is never shown.
 */
export async function revealCustomerMobile(
  actor: CustomersActor,
  customerId: string,
): Promise<ServiceResult<{ mobile: string }>> {
  if (!canRevealCustomerMobile(actor.role)) {
    return forbidden();
  }

  if (!isUuid(customerId)) {
    return validationError("The customer id must be a uuid.");
  }

  const found = await findCustomerMobile(customerId);

  if (found.status === "error") {
    return unavailable();
  }

  if (found.data === null) {
    return notFound();
  }

  const audited = await insertAuditLog({
    action: "customer.mobile_reveal",
    entityTable: "customers",
    entityId: customerId,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    after: { staffId: actor.staffId },
  });

  if (audited.status === "error") {
    return unavailable();
  }

  return { status: "ok", data: { mobile: found.data.mobile } };
}

/** Owner-only internal style note on `customers.notes`; empty text clears it. */
export async function saveCustomerNotes(
  actor: CustomersActor,
  input: { customerId: string; notes: string | null },
): Promise<ServiceResult<{ notes: string | null }>> {
  if (!canEditCustomerNotes(actor.role)) {
    return forbidden();
  }

  if (!isUuid(input.customerId)) {
    return validationError("The customer id must be a uuid.");
  }

  const notes = input.notes === null || input.notes.trim() === "" ? null : input.notes.trim();

  if (notes !== null && notes.length > MAX_CUSTOMER_NOTE_LENGTH) {
    return validationError(`A style note is at most ${MAX_CUSTOMER_NOTE_LENGTH} characters.`);
  }

  const current = await findCustomerNote(input.customerId);

  if (current.status === "error") {
    return unavailable();
  }

  if (current.data === null) {
    return notFound();
  }

  const updated = await updateCustomerNotes(input.customerId, notes);

  if (updated.status === "error" || !updated.data) {
    return updated.status === "ok" ? notFound() : unavailable();
  }

  // Best effort like the Today audit rows: the write already happened, and the
  // action reports success. The audit stores lengths, not the note text.
  await insertAuditLog({
    action: "customer.notes_update",
    entityTable: "customers",
    entityId: input.customerId,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    before: { notesLength: current.data.notes?.length ?? 0 },
    after: { notesLength: notes?.length ?? 0 },
  });

  return { status: "ok", data: { notes } };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Your role cannot browse customers.", 403),
  };
}

function notFound(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("NOT_FOUND", "That customer was not found.", 404),
  };
}

function validationError(message: string): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Customers are unavailable right now. Please try again.",
      503,
    ),
  };
}
