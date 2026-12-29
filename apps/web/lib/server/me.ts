import {
  SETTINGS_DEFAULTS,
  findCustomerById,
  getBookingSettings,
  insertAuditLog,
  upsertConsent,
} from "@/lib/data/booking";
import {
  listAppointmentServiceLines,
  listConsents,
  listCustomerAppointments,
  listStaffDisplayNames,
  updateCustomerFullName,
  type ConsentRecord,
  type ConsentType,
} from "@/lib/data/customer";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";

/**
 * My bookings and message preferences (Phase 3 T6).
 *
 * A customer is identified only by a signed session token (lib/server/session).
 * The response never includes a manage token: those stay per-booking, are
 * delivered once at booking time and are stored only as a hash, so they cannot
 * be re-derived here without weakening that design.
 *
 * Upcoming versus history is decided on the server from status and the
 * appointment's blocked interval. No price, duration or status is taken from
 * the client, and `now` is always passed in.
 */

/** Upper bound for one response; the page shows the newest visits. */
export const MY_APPOINTMENTS_LIMIT = 200;

/** Statuses that can still be changed or attended; everything else is history. */
const ACTIVE_STATUSES = new Set(["confirmed", "checked_in", "in_service"]);

const UNCONFIRMED_STATUSES = new Set(["held"]);

export interface MyAppointmentServiceLine {
  serviceId: string;
  name: string;
  pricePaise: number;
  durationMinutes: number;
  quantity: number;
}

export interface MyAppointment {
  id: string;
  status: string;
  startsAt: string;
  blockedUntil: string;
  durationMinutes: number;
  pricePaise: number;
  staffId: string;
  staffName: string | null;
  services: MyAppointmentServiceLine[];
  createdAt: string;
  cancelledAt: string | null;
}

export interface MyAppointments {
  customer: { fullName: string; mobile: string };
  /** IANA zone the UI should format the instants in. */
  timeZone: string;
  generatedAt: string;
  /** Ascending: the next visit first. */
  upcoming: MyAppointment[];
  /** Descending: the most recent visit first. */
  history: MyAppointment[];
}

export interface ConsentPreference {
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
  updatedAt: string | null;
}

export interface MyPreferences {
  customer: { fullName: string; mobile: string };
  consents: {
    bookingMessages: ConsentPreference;
    marketingMessages: ConsentPreference;
  };
}

export interface UpdatePreferencesRequest {
  fullName?: string;
  consents?: {
    bookingMessages?: boolean;
    marketingMessages?: boolean;
  };
}

/** The customer's own appointments, split for the My bookings page. */
export async function getMyAppointments(
  token: string,
  now: Date = new Date(),
): Promise<ServiceResult<MyAppointments>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  const customer = session.data.customer;
  const [appointments, settings] = await Promise.all([
    listCustomerAppointments(customer.id, MY_APPOINTMENTS_LIMIT),
    getBookingSettings(),
  ]);

  if (appointments.status === "error") {
    return internalError();
  }

  const timeZone = settings.status === "ok" ? settings.data.timeZone : SETTINGS_DEFAULTS.timeZone;

  const base = {
    customer: { fullName: customer.fullName, mobile: customer.mobile },
    timeZone,
    generatedAt: now.toISOString(),
  };

  if (appointments.data.length === 0) {
    return { status: "ok", data: { ...base, upcoming: [], history: [] } };
  }

  // A held row owned by a real customer is not a booking yet; the placeholder
  // customer owns anonymous holds. Filter it here so the page never shows one.
  const rows = appointments.data.filter((row) => !UNCONFIRMED_STATUSES.has(row.status));
  const ids = rows.map((row) => row.id);
  const staffIds = [...new Set(rows.map((row) => row.staffId))];

  const [lines, staffNames] = await Promise.all([
    listAppointmentServiceLines(ids),
    listStaffDisplayNames(staffIds),
  ]);

  if (lines.status === "error" || staffNames.status === "error") {
    return internalError();
  }

  const linesByAppointment = new Map<string, MyAppointmentServiceLine[]>();

  for (const line of lines.data) {
    const list = linesByAppointment.get(line.appointmentId) ?? [];
    list.push({
      serviceId: line.serviceId,
      name: line.serviceName,
      pricePaise: line.pricePaise,
      durationMinutes: line.durationMinutes,
      quantity: line.quantity,
    });
    linesByAppointment.set(line.appointmentId, list);
  }

  const items: MyAppointment[] = rows.map((row) => ({
    id: row.id,
    status: row.status,
    startsAt: row.startsAt,
    blockedUntil: row.blockedUntil,
    durationMinutes: row.durationMinutes,
    pricePaise: row.pricePaise,
    staffId: row.staffId,
    staffName: staffNames.data[row.staffId] ?? null,
    services: linesByAppointment.get(row.id) ?? [],
    createdAt: row.createdAt,
    cancelledAt: row.cancelledAt,
  }));

  const nowMs = now.getTime();
  const upcoming = items
    .filter((item) => ACTIVE_STATUSES.has(item.status) && Date.parse(item.blockedUntil) > nowMs)
    .sort((a, b) => instant(a.startsAt) - instant(b.startsAt));
  const upcomingIds = new Set(upcoming.map((item) => item.id));
  const history = items
    .filter((item) => !upcomingIds.has(item.id))
    .sort((a, b) => instant(b.startsAt) - instant(a.startsAt));

  return { status: "ok", data: { ...base, upcoming, history } };
}

/** The current name and consent state. */
export async function getMyPreferences(
  token: string,
  now: Date = new Date(),
): Promise<ServiceResult<MyPreferences>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  const customer = session.data.customer;
  const consents = await listConsents(customer.id);

  if (consents.status === "error") {
    return internalError();
  }

  return {
    status: "ok",
    data: {
      customer: { fullName: customer.fullName, mobile: customer.mobile },
      consents: toPreferenceMap(consents.data),
    },
  };
}

/**
 * Updates the optional display name and/or the two message consents.
 *
 * Each consent keeps its own row (unique per customer and type). Granting
 * records `granted_at = now` and clears `revoked_at`; revoking keeps the last
 * `granted_at` for history and sets `revoked_at = now`, which the schema allows
 * and the booking flow's simpler write already relies on. `booking_messages`
 * and `marketing_messages` stay strictly separate (docs/SPEC.md §2 rule 4).
 */
export async function updateMyPreferences(
  token: string,
  request: UpdatePreferencesRequest,
  now: Date = new Date(),
): Promise<ServiceResult<MyPreferences>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  const customer = session.data.customer;
  const bookingMessages = request.consents?.bookingMessages;
  const marketingMessages = request.consents?.marketingMessages;
  const changesConsents = bookingMessages !== undefined || marketingMessages !== undefined;

  if (request.fullName === undefined && !changesConsents) {
    return {
      status: "error",
      error: serviceError(
        "VALIDATION_ERROR",
        "Choose a name or a message preference to update.",
        400,
      ),
    };
  }

  const current = await listConsents(customer.id);

  if (current.status === "error") {
    return internalError();
  }

  const before = {
    fullName: customer.fullName,
    consents: toPreferenceMap(current.data),
  };

  if (request.fullName !== undefined && request.fullName !== customer.fullName) {
    const renamed = await updateCustomerFullName(customer.id, request.fullName);

    if (renamed.status === "error") {
      return internalError();
    }

    if (!renamed.data) {
      return sessionInvalid();
    }
  }

  const nowIso = now.toISOString();
  const existing = new Map(current.data.map((row) => [row.type, row]));
  const updates: { type: ConsentType; granted: boolean }[] = [
    ...(bookingMessages === undefined
      ? []
      : [{ type: "booking_messages" as const, granted: bookingMessages }]),
    ...(marketingMessages === undefined
      ? []
      : [{ type: "marketing_messages" as const, granted: marketingMessages }]),
  ];

  for (const update of updates) {
    const row = existing.get(update.type);
    const saved = await upsertConsent({
      customerId: customer.id,
      type: update.type,
      granted: update.granted,
      source: "preferences",
      nowIso,
      // Preserve the last grant when revoking; clear it only if never granted.
      grantedAtIso: update.granted ? nowIso : (row?.grantedAt ?? null),
    });

    if (saved.status === "error") {
      return internalError();
    }
  }

  const [refreshedCustomer, refreshedConsents] = await Promise.all([
    findCustomerById(customer.id),
    listConsents(customer.id),
  ]);

  if (refreshedConsents.status === "error") {
    return internalError();
  }

  if (refreshedCustomer.status === "error") {
    return internalError();
  }

  if (refreshedCustomer.data === null) {
    return sessionInvalid();
  }

  const after = toPreferenceMap(refreshedConsents.data);

  // Best effort: the consent timestamps are the record; the audit row is the
  // operator trail and must not turn a successful preference change into a 500.
  await insertAuditLog({
    action: "customer.preferences",
    entityTable: "customers",
    entityId: customer.id,
    actorRole: "customer_session",
    before,
    after: { fullName: refreshedCustomer.data.fullName, consents: after },
  });

  return {
    status: "ok",
    data: {
      customer: {
        fullName: refreshedCustomer.data.fullName,
        mobile: refreshedCustomer.data.mobile,
      },
      consents: after,
    },
  };
}

/** Missing rows mean "not granted": the schema stores a row only once asked. */
function toPreferenceMap(records: readonly ConsentRecord[]): MyPreferences["consents"] {
  const byType = new Map(records.map((row) => [row.type, row]));

  const build = (type: ConsentType): ConsentPreference => {
    const row = byType.get(type);

    return row === undefined
      ? { granted: false, grantedAt: null, revokedAt: null, updatedAt: null }
      : {
          granted: row.granted,
          grantedAt: row.grantedAt,
          revokedAt: row.revokedAt,
          updatedAt: row.updatedAt,
        };
  };

  return {
    bookingMessages: build("booking_messages"),
    marketingMessages: build("marketing_messages"),
  };
}

function instant(value: string): number {
  const parsed = Date.parse(value);

  return Number.isNaN(parsed) ? 0 : parsed;
}

function sessionInvalid() {
  return {
    status: "error" as const,
    error: serviceError("SESSION_INVALID", "Please sign in again to continue.", 401),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
