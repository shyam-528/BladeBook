import type { AdminStaffIdentity } from "@/lib/admin/access";
import { can } from "@/lib/admin/permissions";
import type { StaffRole } from "@/lib/admin/roles";
import {
  canCreatePhoneBooking,
  canManageWalkinQueue,
  canViewAllBarbers,
  dayWindow,
  decideAppointmentAction,
  decideWalkinAction,
  isAppointmentAction,
  isWalkinAction,
  maskMobile,
  needsAttention,
  NO_SHOW_GRACE_MINUTES,
  SHOP_TIME_ZONE,
  zonedWallTimeToInstant,
  type AppointmentAction,
  type AppointmentStatus,
  type WalkinAction,
} from "@/lib/admin/today";
import { queueTicket, type WalkinStatus } from "@/lib/domain/queue";
import {
  findQueueEntryForAdmin,
  loadTodayRows,
  markAppointmentSource,
  updateAppointmentProgress,
  updateQueueEntryStatus,
  type StatusUpdateOutcome,
} from "@/lib/data/admin-today";
import {
  attachCustomerToHold,
  confirmAppointment,
  createCustomer,
  expireHoldRow,
  findAppointmentById,
  findConfirmedBookingForCustomerAt,
  findCustomerByMobile,
  findStaffName,
  insertAuditLog,
  upsertConsent,
} from "@/lib/data/booking";
import { addDays, formatDateKeyLong, todayKey } from "@/lib/datetime";
import { enqueueBookingConfirmation } from "@/lib/server/booking-automation";
import { getServiceCatalogue, getStaffCatalogue } from "@/lib/server/catalogue";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { createHold } from "@/lib/server/holds";
import { recordCompletedVisit } from "@/lib/server/loyalty";
import { projectNextWalkin, scanQueueUpdates } from "@/lib/server/queue";
import { isUuid, normalizeIndianMobile } from "@/lib/server/validation";

/**
 * Today screen services (Phase 6 T2, docs/SPEC.md §10, UX §6.1).
 *
 * Every function takes the actor resolved by `requireAdminArea("today")` and
 * re-applies the role matrix before touching data - the guard in the server
 * action is the entry check, this is the decision. The database enforces the
 * same rules again (RLS for reads and progress writes, the exclusion
 * constraint for bookings, the status-flow trigger for transitions).
 *
 * Nothing here computes a price, duration or availability in the browser:
 * the phone booking reuses the hold service, which reads them from the
 * catalogue, and every status change is a guarded database write.
 */

export type TodayActor = Pick<AdminStaffIdentity, "staffId" | "displayName" | "role">;

// ---------------------------------------------------------------------------
// Board read
// ---------------------------------------------------------------------------

export interface TodayAppointment {
  id: string;
  status: AppointmentStatus;
  source: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  pricePaise: number;
  staffId: string;
  /** Null only if the staff row is not visible; the UI shows a neutral label. */
  staffName: string | null;
  customerName: string | null;
  /** Masked on the server; the raw mobile never reaches the page. */
  customerMobile: string;
  services: string[];
  /**
   * "hidden" when the role cannot read payments (a barber: payments has no
   * barber RLS policy, so no rows is not the same as unpaid).
   */
  paymentState: "unpaid" | "pending" | "paid" | "refunded" | "failed" | "hidden";
  needsAttention: boolean;
}

export interface TodayBarberColumn {
  staffId: string;
  staffName: string | null;
  appointments: TodayAppointment[];
}

export interface TodayQueueEntry {
  id: string;
  ticket: string;
  /** Place among all active entries; null when a barber may only see their own. */
  position: number | null;
  name: string | null;
  mobile: string;
  serviceName: string | null;
  staffId: string | null;
  staffName: string | null;
  status: WalkinStatus;
  joinedAt: string;
  startedAt: string | null;
  waitMinutes: number | null;
}

export interface TodayBookingOption {
  id: string;
  name: string;
  pricePaise: number;
  durationMinutes: number;
}

export interface TodayBarberOption {
  id: string;
  displayName: string;
  serviceIds: string[];
}

export interface TodayBoard {
  dateKey: string;
  todayKey: string;
  nowIso: string;
  dateLabel: string;
  timeZone: string;
  role: StaffRole;
  columns: TodayBarberColumn[];
  queue: TodayQueueEntry[];
  attentionCount: number;
  can: {
    viewAllBarbers: boolean;
    phoneBooking: boolean;
    manageWalkins: boolean;
  };
  /** Phone-booking form options; empty when the catalogue could not load. */
  services: TodayBookingOption[];
  barbers: TodayBarberOption[];
  catalogueAvailable: boolean;
}

function paymentState(rows: readonly { status: string }[]): TodayAppointment["paymentState"] {
  if (rows.length === 0) {
    return "unpaid";
  }

  const statuses = new Set(rows.map((row) => row.status));

  if (statuses.has("captured") || statuses.has("authorized")) {
    return "paid";
  }

  if (statuses.has("pending") || statuses.has("created")) {
    return "pending";
  }

  if (statuses.has("refunded") || statuses.has("partially_refunded")) {
    return "refunded";
  }

  return "failed";
}

/** One shop-local day, grouped per barber. A barber only gets their own data. */
export async function loadTodayBoard(
  actor: TodayActor,
  now: Date = new Date(),
  requestedDate?: string,
): Promise<ServiceResult<TodayBoard>> {
  const today = todayKey(SHOP_TIME_ZONE, now);
  const dateKey =
    requestedDate &&
    can(actor.role, "today.appointment_change") &&
    requestedDate >= today &&
    requestedDate <= addDays(today, 30) &&
    dayWindow(requestedDate)
      ? requestedDate
      : today;
  const window = dayWindow(dateKey);

  if (window === null) {
    return unavailable();
  }

  const mayBook = canCreatePhoneBooking(actor.role);

  const [rows, serviceCatalogue, staffCatalogue] = await Promise.all([
    loadTodayRows(window.startsAt, window.endsAt),
    mayBook ? getServiceCatalogue() : Promise.resolve(null),
    mayBook ? getStaffCatalogue() : Promise.resolve(null),
  ]);

  if (rows.status === "error") {
    return unavailable();
  }

  const staffById = new Map(rows.data.staff.map((row) => [row.id, row]));
  const customerById = new Map(rows.data.customers.map((row) => [row.id, row]));
  const servicesByAppointment = new Map<string, string[]>();
  const paymentsByAppointment = new Map<string, { status: string }[]>();

  for (const line of rows.data.serviceLines) {
    const list = servicesByAppointment.get(line.appointmentId) ?? [];
    for (let index = 0; index < line.quantity; index += 1) {
      list.push(line.serviceName);
    }
    servicesByAppointment.set(line.appointmentId, list);
  }

  for (const payment of rows.data.payments) {
    if (payment.appointmentId === null) {
      continue;
    }

    const list = paymentsByAppointment.get(payment.appointmentId) ?? [];
    list.push({ status: payment.status });
    paymentsByAppointment.set(payment.appointmentId, list);
  }

  const visible = rows.data.appointments.filter(
    (row) => canViewAllBarbers(actor.role) || row.staffId === actor.staffId,
  );

  // payments has no barber RLS policy, so a barber reading zero rows is not
  // evidence of "unpaid". Only a role that can open Money gets a state; the
  // others get the neutral "hidden" label instead of a false "Pay at shop".
  const canSeePayments = can(actor.role, "money.view");

  const columns = new Map<string, TodayAppointment[]>();

  if (!canViewAllBarbers(actor.role)) {
    columns.set(actor.staffId, []);
  }

  for (const row of visible) {
    const customer = customerById.get(row.customerId);
    const appointment: TodayAppointment = {
      id: row.id,
      status: row.status as AppointmentStatus,
      source: row.source,
      startsAt: row.startsAt,
      endsAt: row.blockedUntil,
      durationMinutes: row.durationMinutes,
      pricePaise: row.pricePaise,
      staffId: row.staffId,
      staffName: staffById.get(row.staffId)?.displayName ?? null,
      customerName: customer?.fullName ?? null,
      customerMobile: maskMobile(customer?.mobile ?? ""),
      services: servicesByAppointment.get(row.id) ?? [],
      paymentState: canSeePayments
        ? paymentState(paymentsByAppointment.get(row.id) ?? [])
        : "hidden",
      needsAttention: needsAttention({
        status: row.status as AppointmentStatus,
        startsAt: row.startsAt,
        now,
        graceMinutes: NO_SHOW_GRACE_MINUTES,
      }),
    };

    const list = columns.get(row.staffId) ?? [];
    list.push(appointment);
    columns.set(row.staffId, list);
  }

  const staffOrder = new Map(rows.data.staff.map((row, index) => [row.id, index]));
  const grouped: TodayBarberColumn[] = [...columns.entries()]
    .map(([staffId, appointments]) => ({
      staffId,
      staffName:
        staffById.get(staffId)?.displayName ??
        (staffId === actor.staffId ? actor.displayName : null),
      appointments: [...appointments].sort(
        (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id),
      ),
    }))
    .sort(
      (a, b) =>
        (staffOrder.get(a.staffId) ?? Number.MAX_SAFE_INTEGER) -
          (staffOrder.get(b.staffId) ?? Number.MAX_SAFE_INTEGER) ||
        (a.staffName ?? "").localeCompare(b.staffName ?? ""),
    );

  const queue = rows.data.queue
    .filter((row) => canViewAllBarbers(actor.role) || row.staffId === actor.staffId)
    .map((row, index) => ({
      id: row.id,
      ticket: queueTicket(row.id),
      position: canViewAllBarbers(actor.role) ? index + 1 : null,
      name: row.guestName,
      mobile: maskMobile(row.guestMobile ?? ""),
      serviceName: row.serviceName,
      staffId: row.staffId,
      staffName: row.staffId === null ? null : (staffById.get(row.staffId)?.displayName ?? null),
      status: row.status,
      joinedAt: row.joinedAt,
      startedAt: row.startedAt,
      waitMinutes: row.status === "in_service" ? 0 : row.estimatedWaitMinutes,
    }));

  const services =
    serviceCatalogue !== null && serviceCatalogue.status === "ok"
      ? serviceCatalogue.data.services.map((service) => ({
          id: service.id,
          name: service.name,
          pricePaise: service.pricePaise,
          durationMinutes: service.durationMinutes,
        }))
      : [];

  const barbers =
    staffCatalogue !== null && staffCatalogue.status === "ok"
      ? staffCatalogue.data.staff.map((member) => ({
          id: member.id,
          displayName: member.displayName,
          serviceIds: member.serviceIds,
        }))
      : [];

  return {
    status: "ok",
    data: {
      dateKey,
      todayKey: today,
      nowIso: now.toISOString(),
      dateLabel: formatDateKeyLong(dateKey),
      timeZone: SHOP_TIME_ZONE,
      role: actor.role,
      columns: grouped,
      queue,
      attentionCount: grouped.reduce(
        (sum, column) => sum + column.appointments.filter((row) => row.needsAttention).length,
        0,
      ),
      can: {
        viewAllBarbers: canViewAllBarbers(actor.role),
        phoneBooking: mayBook,
        manageWalkins: canManageWalkinQueue(actor.role),
      },
      services,
      barbers,
      catalogueAvailable:
        serviceCatalogue !== null &&
        serviceCatalogue.status === "ok" &&
        staffCatalogue !== null &&
        staffCatalogue.status === "ok",
    },
  };
}

// ---------------------------------------------------------------------------
// Appointment progress
// ---------------------------------------------------------------------------

export interface AppointmentStatusChange {
  appointmentId: string;
  outcome: "updated" | "already";
  status: AppointmentStatus;
}

const TIMESTAMP_COLUMN: Record<
  AppointmentAction,
  "checked_in_at" | "started_at" | "completed_at" | null
> = {
  check_in: "checked_in_at",
  start: "started_at",
  complete: "completed_at",
  no_show: null,
};

/**
 * check-in / start / complete / no-show for one appointment.
 *
 * The actor is checked against the appointment's barber before the status is
 * even looked at, the status flow decides what is legal, and the no-show needs
 * the grace window to have passed. The write is guarded by the current status,
 * so two staff tapping at once cannot apply two transitions; a retry of the
 * same action is reported as already done.
 */
export async function changeAppointmentStatus(
  actor: TodayActor,
  input: { appointmentId: string; action: AppointmentAction },
  now: Date = new Date(),
): Promise<ServiceResult<AppointmentStatusChange>> {
  if (!isUuid(input.appointmentId)) {
    return validationError("The appointment id must be a uuid.");
  }

  if (!isAppointmentAction(input.action)) {
    return validationError("Unknown appointment action.");
  }

  const loaded = await findAppointmentById(input.appointmentId);

  if (loaded.status === "error") {
    return unavailable();
  }

  if (loaded.data === null) {
    return appointmentNotFound();
  }

  const appointment = loaded.data;
  const decision = decideAppointmentAction({
    action: input.action,
    currentStatus: appointment.status as AppointmentStatus,
    role: actor.role,
    actorStaffId: actor.staffId,
    appointmentStaffId: appointment.staffId,
    startsAt: appointment.startsAt,
    now,
    graceMinutes: NO_SHOW_GRACE_MINUTES,
  });

  switch (decision.outcome) {
    case "denied":
      return forbidden();
    case "invalid":
      return invalidTransition(decision.current);
    case "too_early":
      return {
        status: "error",
        error: serviceError(
          "TOO_EARLY",
          "A no-show can only be marked after the late-arrival grace.",
          409,
          { notBefore: decision.notBefore },
        ),
      };
    case "already":
      return {
        status: "ok",
        data: { appointmentId: appointment.id, outcome: "already", status: decision.to },
      };
    case "ok":
      break;
  }

  const written = await updateAppointmentProgress({
    id: appointment.id,
    from: [appointment.status],
    to: decision.to,
    nowIso: now.toISOString(),
    timestampColumn: TIMESTAMP_COLUMN[input.action],
  });

  if (written === "error") {
    return unavailable();
  }

  if (written === "not_found") {
    return appointmentNotFound();
  }

  if (written === "invalid") {
    return invalidTransition(appointment.status as AppointmentStatus);
  }

  if (written === "ok") {
    await insertAuditLog({
      action: "appointment.status_change",
      entityTable: "appointments",
      entityId: appointment.id,
      actorRole: `staff_${actor.role}`,
      actorStaffId: actor.staffId,
      before: { status: appointment.status },
      after: {
        status: decision.to,
        action: input.action,
        staffId: actor.staffId,
      },
    });

    await runQueueScan(now);

    // A20/A21: a completed visit earns its stamp (and every 10th a reward);
    // a referred friend's first paid visit credits both. Best effort: the
    // status change already succeeded and the healing sweep repairs a loss.
    if (decision.to === "completed") {
      try {
        await recordCompletedVisit(appointment.id, now);
      } catch {
        // Never part of the staff action.
      }
    }
  }

  return {
    status: "ok",
    data: {
      appointmentId: appointment.id,
      outcome: written === "ok" ? "updated" : "already",
      status: decision.to,
    },
  };
}

// ---------------------------------------------------------------------------
// Phone booking
// ---------------------------------------------------------------------------

export interface PhoneBookingRequest {
  fullName: string;
  mobile: string;
  serviceId: string;
  staffId?: string;
  /** Shop-local calendar day, YYYY-MM-DD. */
  date: string;
  /** Shop-local wall time, HH:MM. */
  time: string;
  /** The staff member recorded the customer's explicit booking-message opt-in. */
  consentBookingMessages: boolean;
  /**
   * Generated once per dialog submission (crypto.randomUUID), not per request.
   * A double submit or a retried action carries the same key, and the server
   * answers with the first booking instead of booking the chair twice.
   */
  idempotencyKey: string;
}

export interface PhoneBookingResult {
  appointmentId: string;
  startsAt: string;
  staffId: string;
  staffName: string | null;
  pricePaise: number;
  durationMinutes: number;
  customerName: string;
  customerMobile: string;
}

/**
 * A booking taken at the desk (phone or in person), without OTP.
 *
 * The customer's mobile is the identity: the staff member read it back to the
 * customer. The hold service computes price, duration and availability from
 * the database and the exclusion constraint still decides races - a desk
 * booking can never double-book either. Payment is collected at the shop:
 * no payment row is created here, and the price is the appointment snapshot.
 * Messages are only queued when the staff member ticked the explicit consent
 * box; nothing is ever sent implicitly.
 *
 * Idempotency: the form sends one key per dialog submission. A double submit
 * (or a retried action) returns the first booking instead of creating a second
 * hold and a second A1. Two guards cover it:
 *  - in this process, the key single-flights the attempt and replays a success;
 *  - across instances, a confirmed appointment of the same customer at the
 *    same start instant is returned as the original booking.
 * A retry racing the first attempt on two different server instances at once
 * is still a known gap: closing it needs a unique idempotency column on
 * appointments (see the report).
 */
export async function createPhoneBooking(
  actor: TodayActor,
  request: PhoneBookingRequest,
  now: Date = new Date(),
): Promise<ServiceResult<PhoneBookingResult>> {
  if (!canCreatePhoneBooking(actor.role)) {
    return forbidden();
  }

  const fullName = request.fullName.trim();
  const mobile = normalizeIndianMobile(request.mobile);

  if (fullName.length === 0 || fullName.length > 120) {
    return validationError("Enter the customer's name.");
  }

  if (mobile === null) {
    return validationError("Enter a valid Indian mobile number.");
  }

  if (!isUuid(request.serviceId)) {
    return validationError("Choose a service.");
  }

  if (request.staffId !== undefined && !isUuid(request.staffId)) {
    return validationError("Choose a barber, or leave it as any available.");
  }

  if (!isUuid(request.idempotencyKey)) {
    return validationError("This booking form expired. Reopen it and try again.");
  }

  const startsMs = zonedWallTimeToInstant(request.date, request.time, SHOP_TIME_ZONE);

  if (startsMs === null) {
    return validationError("Choose a valid date and time.");
  }

  const startsAtIso = new Date(startsMs).toISOString();
  const key = request.idempotencyKey;

  prunePhoneBookingReplays(now.getTime());

  const replayed = phoneBookingReplays.get(key);

  if (replayed !== undefined) {
    return replayed.result;
  }

  const running = phoneBookingInFlight.get(key);

  if (running !== undefined) {
    return running;
  }

  // Registered before the first await, so a concurrent retry of this
  // submission awaits this promise instead of starting a second hold.
  const attempt = (async (): Promise<ServiceResult<PhoneBookingResult>> => {
    // A retry may land on another instance, where the map above is empty. The
    // confirmed row is the durable record: same customer, same instant.
    const existing = await findConfirmedBookingForCustomerAt(mobile, startsAtIso);

    if (existing.status === "error") {
      return unavailable();
    }

    if (existing.data !== null) {
      return phoneBookingSuccess({
        appointmentId: existing.data.appointmentId,
        staffId: existing.data.staffId,
        pricePaise: existing.data.pricePaise,
        durationMinutes: existing.data.durationMinutes,
        customer: existing.data.customer,
        startsAt: existing.data.startsAt,
      });
    }

    if (startsMs <= now.getTime()) {
      return validationError("That time has already passed.");
    }

    return performPhoneBooking(actor, request, fullName, mobile, startsAtIso, now);
  })()
    .then((result) => {
      if (result.status === "ok") {
        phoneBookingReplays.set(key, {
          result,
          expiresAt: now.getTime() + PHONE_BOOKING_REPLAY_TTL_MS,
        });
      }

      return result;
    })
    .catch(() => unavailable())
    .finally(() => {
      phoneBookingInFlight.delete(key);
    });

  phoneBookingInFlight.set(key, attempt);

  return attempt;
}

/** How long a successful desk booking is replayed from this process's map. */
const PHONE_BOOKING_REPLAY_TTL_MS = 10 * 60_000;

/**
 * Successful phone-booking results by idempotency key, and the attempts still
 * running. Process-local by design: see the note on createPhoneBooking.
 */
const phoneBookingReplays = new Map<
  string,
  { result: ServiceResult<PhoneBookingResult>; expiresAt: number }
>();
const phoneBookingInFlight = new Map<string, Promise<ServiceResult<PhoneBookingResult>>>();

function prunePhoneBookingReplays(nowMs: number): void {
  for (const [key, entry] of phoneBookingReplays) {
    if (entry.expiresAt <= nowMs) {
      phoneBookingReplays.delete(key);
    }
  }
}

async function performPhoneBooking(
  actor: TodayActor,
  request: PhoneBookingRequest,
  fullName: string,
  mobile: string,
  startsAt: string,
  now: Date,
): Promise<ServiceResult<PhoneBookingResult>> {
  const hold = await createHold(
    {
      serviceId: request.serviceId,
      startsAt,
      ...(request.staffId === undefined ? {} : { staffId: request.staffId }),
    },
    now,
  );

  if (hold.status === "error") {
    // Includes 409 SLOT_TAKEN with fresh alternatives from the slot engine
    // and 404 for a service or barber that does not exist. Nothing was
    // written, so no customer row is created for a failed booking either.
    return hold;
  }

  // The hold exists (the exclusion constraint accepted it). From here every
  // failure releases it again instead of leaving a chair blocked.
  const customer = await findOrCreateCustomer(mobile, fullName);

  if (customer.status === "error") {
    await expireHoldRow(hold.data.id);
    return customer;
  }

  const attached = await attachCustomerToHold(hold.data.id, customer.data.id);

  if (attached.status === "error" || !attached.data) {
    await expireHoldRow(hold.data.id);
    return unavailable();
  }

  const sourced = await markAppointmentSource(hold.data.id, "phone");

  if (!sourced) {
    await expireHoldRow(hold.data.id);
    return unavailable();
  }

  const confirmed = await confirmAppointment(hold.data.id, customer.data.id, now.toISOString());

  if (confirmed.status === "error") {
    await expireHoldRow(hold.data.id);
    return unavailable();
  }

  if (!confirmed.data) {
    // Someone changed the hold between the write and the confirm. If it is
    // confirmed already this is a retry; otherwise nothing is booked.
    const again = await findAppointmentById(hold.data.id);

    if (again.status === "ok" && again.data?.status === "confirmed") {
      return phoneBookingSuccess({
        appointmentId: hold.data.id,
        staffId: hold.data.staffId,
        pricePaise: hold.data.pricePaise,
        durationMinutes: hold.data.durationMinutes,
        customer: customer.data,
        startsAt: hold.data.startsAt,
      });
    }

    await expireHoldRow(hold.data.id);
    return {
      status: "error",
      error: serviceError("SLOT_TAKEN", "That time was just taken. Pick another time.", 409),
    };
  }

  if (request.consentBookingMessages) {
    await upsertConsent({
      customerId: customer.data.id,
      type: "booking_messages",
      granted: true,
      source: "phone_booking",
      nowIso: now.toISOString(),
    });

    // A1 is queued, never sent here; the worker re-checks consent. Best effort:
    // the booking exists and must not fail because a message could not queue.
    await enqueueBookingConfirmation({
      appointmentId: hold.data.id,
      customerId: customer.data.id,
      manageToken: hold.data.manageToken,
      now,
    });
  }

  await insertAuditLog({
    action: "booking.phone_create",
    entityTable: "appointments",
    entityId: hold.data.id,
    actorRole: `staff_${actor.role}`,
    actorStaffId: actor.staffId,
    after: {
      startsAt: hold.data.startsAt,
      staffId: hold.data.staffId,
      pricePaise: hold.data.pricePaise,
      durationMinutes: hold.data.durationMinutes,
      consentBookingMessages: request.consentBookingMessages,
      createdBy: actor.staffId,
    },
  });

  return phoneBookingSuccess({
    appointmentId: hold.data.id,
    staffId: hold.data.staffId,
    pricePaise: hold.data.pricePaise,
    durationMinutes: hold.data.durationMinutes,
    customer: customer.data,
    startsAt: hold.data.startsAt,
  });
}

async function phoneBookingSuccess(input: {
  appointmentId: string;
  staffId: string;
  pricePaise: number;
  durationMinutes: number;
  customer: { fullName: string; mobile: string };
  startsAt: string;
}): Promise<ServiceResult<PhoneBookingResult>> {
  const staffName = await findStaffName(input.staffId);

  return {
    status: "ok",
    data: {
      appointmentId: input.appointmentId,
      startsAt: input.startsAt,
      staffId: input.staffId,
      staffName: staffName.status === "ok" ? staffName.data : null,
      pricePaise: input.pricePaise,
      durationMinutes: input.durationMinutes,
      customerName: input.customer.fullName,
      customerMobile: maskMobile(input.customer.mobile),
    },
  };
}

async function findOrCreateCustomer(
  mobile: string,
  fullName: string,
): Promise<ServiceResult<{ id: string; fullName: string; mobile: string }>> {
  const existing = await findCustomerByMobile(mobile);

  if (existing.status === "error") {
    return unavailable();
  }

  if (existing.data !== null) {
    return {
      status: "ok",
      data: { id: existing.data.id, fullName: existing.data.fullName, mobile },
    };
  }

  const created = await createCustomer({ fullName, mobile });

  if (created.status === "error") {
    return unavailable();
  }

  return { status: "ok", data: { id: created.data, fullName, mobile } };
}

// ---------------------------------------------------------------------------
// Walk-in queue
// ---------------------------------------------------------------------------

export interface WalkinChange {
  entryId: string;
  status: WalkinStatus;
  outcome: "updated" | "already";
}

/**
 * call next / start / complete / remove / no-show for a walk-in.
 *
 * "Call next" seats the first waiting entry in fair join order with the barber
 * the queue engine projects (never a client-supplied one). "Start" may assign a
 * barber only when the entry has none yet, and only a real staff row. Every
 * write is guarded by the current status and audited.
 */
export async function manageWalkin(
  actor: TodayActor,
  input: { action: WalkinAction; entryId?: string; staffId?: string },
  now: Date = new Date(),
): Promise<ServiceResult<WalkinChange>> {
  if (!canManageWalkinQueue(actor.role)) {
    return forbidden();
  }

  if (!isWalkinAction(input.action)) {
    return validationError("Unknown walk-in action.");
  }

  if (input.action === "call_next") {
    const projection = await projectNextWalkin(now);

    if (projection.status === "error") {
      return unavailable();
    }

    if (projection.data === null) {
      return {
        status: "error",
        error: serviceError("QUEUE_EMPTY", "No one is waiting in the walk-in queue.", 409),
      };
    }

    const written = await updateQueueEntryStatus({
      id: projection.data.entryId,
      from: ["waiting"],
      to: "called",
      nowIso: now.toISOString(),
      staffId: projection.data.staffId,
    });

    return finishWalkinChange(
      actor,
      input.action,
      projection.data.entryId,
      "called",
      written,
      now,
      "waiting",
    );
  }

  if (input.entryId === undefined || !isUuid(input.entryId)) {
    return validationError("The walk-in id must be a uuid.");
  }

  const entry = await findQueueEntryForAdmin(input.entryId);

  if (entry.status === "error") {
    return unavailable();
  }

  if (entry.data === null) {
    return {
      status: "error",
      error: serviceError("QUEUE_ENTRY_NOT_FOUND", "This walk-in is no longer in the queue.", 404),
    };
  }

  const decision = decideWalkinAction(input.action, entry.data.status);

  if (decision.outcome === "already") {
    return {
      status: "ok",
      data: { entryId: entry.data.id, status: decision.to, outcome: "already" },
    };
  }

  if (decision.outcome === "invalid") {
    return queueInvalidTransition(decision.current);
  }

  let assignee: string | null | undefined;

  if (input.action === "start" && entry.data.staffId === null) {
    if (input.staffId === undefined || !isUuid(input.staffId)) {
      return validationError("Choose a barber before starting this walk-in.");
    }

    const staff = await findStaffName(input.staffId);

    if (staff.status === "error") {
      return unavailable();
    }

    if (staff.data === null) {
      return {
        status: "error",
        error: serviceError("STAFF_NOT_FOUND", "That barber was not found.", 404),
      };
    }

    assignee = input.staffId;
  }

  const written = await updateQueueEntryStatus({
    id: entry.data.id,
    from: decision.from,
    to: decision.to,
    nowIso: now.toISOString(),
    ...(assignee === undefined ? {} : { staffId: assignee }),
  });

  return finishWalkinChange(
    actor,
    input.action,
    entry.data.id,
    decision.to,
    written,
    now,
    entry.data.status,
  );
}

async function finishWalkinChange(
  actor: TodayActor,
  action: WalkinAction,
  entryId: string,
  to: WalkinStatus,
  written: StatusUpdateOutcome,
  now: Date,
  previousStatus: WalkinStatus,
): Promise<ServiceResult<WalkinChange>> {
  if (written === "error") {
    return unavailable();
  }

  if (written === "not_found") {
    return {
      status: "error",
      error: serviceError("QUEUE_ENTRY_NOT_FOUND", "This walk-in is no longer in the queue.", 404),
    };
  }

  if (written === "invalid") {
    return queueInvalidTransition(null);
  }

  if (written === "ok") {
    await insertAuditLog({
      action: "queue.status_change",
      entityTable: "walkin_queue",
      entityId: entryId,
      actorRole: `staff_${actor.role}`,
      actorStaffId: actor.staffId,
      before: { status: previousStatus },
      after: { status: to, action, staffId: actor.staffId },
    });

    await runQueueScan(now);
  }

  return {
    status: "ok",
    data: { entryId, status: to, outcome: written === "ok" ? "updated" : "already" },
  };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** A9 "you are next" after a chair or queue change. Best effort by design. */
async function runQueueScan(now: Date): Promise<void> {
  try {
    await scanQueueUpdates(now);
  } catch {
    // The scan is an automation trigger, never part of the staff action.
  }
}

function validationError(message: string): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function forbidden(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("FORBIDDEN", "Your role cannot do that on Today.", 403),
  };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "The day board is unavailable right now. Please try again.",
      503,
    ),
  };
}

function appointmentNotFound(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("APPOINTMENT_NOT_FOUND", "This appointment was not found.", 404),
  };
}

function invalidTransition(current: AppointmentStatus): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "INVALID_TRANSITION",
      "This appointment changed. Reload to continue.",
      409,
      { current },
    ),
  };
}

function queueInvalidTransition(current: WalkinStatus | null): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "QUEUE_INVALID_TRANSITION",
      "This walk-in changed. Reload to continue.",
      409,
      current === null ? undefined : { current },
    ),
  };
}
