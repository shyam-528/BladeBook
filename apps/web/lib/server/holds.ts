import { localDateKey } from "@/lib/domain/assignment";
import {
  deleteAppointment,
  ensureGuestCustomer,
  expireHoldRow,
  findHoldAppointment,
  insertAppointmentService,
  insertHold,
  type InsertHoldOutcome,
} from "@/lib/data/booking";
import {
  alternativesFor,
  buildAvailability,
  type AvailabilityResponse,
} from "@/lib/server/availability";
import { loadBookingContext } from "@/lib/server/booking-context";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { releaseExpiredHolds } from "@/lib/server/hold-expiry";
import { createManageToken, hashManageToken, verifyManageToken } from "@/lib/server/manage-token";
import { withSlotLock } from "@/lib/server/slot-lock";
import { isUuid, parseInstant } from "@/lib/server/validation";

/**
 * Slot holds (Phase 3 T2).
 *
 * A hold is an appointment row with status `held`, protected by the database
 * exclusion constraint. The server recomputes duration, buffer and price from
 * the service row - never from the request - validates the slot against
 * generated availability and stores only a hash of the manage token.
 *
 * Expiry: `hold_expires_at = now + settings.hold_minutes` (5 by default) and
 * `blocked_until = starts_at + duration + cleanup buffer`. The hold timer in
 * the UI is display only; the server rejects actions on an expired hold.
 */

export interface CreateHoldRequest {
  additionalServices?: string[];
  serviceId: string;
  startsAt: string;
  staffId?: string;
  anyBarber?: boolean;
}

export interface HoldResponse {
  id: string;
  staffId: string;
  startsAt: string;
  blockedUntil: string;
  expiresAt: string;
  pricePaise: number;
  durationMinutes: number;
  /** Returned once; only the SHA-256 hash is stored. */
  manageToken: string;
}

export interface ReleaseHoldResponse {
  id: string;
  status: "expired";
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_TOKEN_LENGTH = 200;
const MAX_TOKEN_ATTEMPTS = 2;
/** Whole hold attempts, including a fresh availability read before a retry. */
const MAX_HOLD_ATTEMPTS = 3;

export async function createHold(
  request: CreateHoldRequest,
  now: Date = new Date(),
): Promise<ServiceResult<HoldResponse>> {
  if (request.staffId !== undefined && request.anyBarber === true) {
    return validationError("Use either staffId or anyBarber, not both.");
  }

  const startsAtMs = parseInstant(request.startsAt);

  if (startsAtMs === null) {
    return validationError("startsAt must be an ISO instant with an offset.");
  }

  const startsAt = new Date(startsAtMs);

  // A5: release abandoned holds first, so an expired hold never produces a
  // false conflict or hides a slot. Best effort: the exclusion constraint
  // still decides races.
  await releaseExpiredHolds(now);

  // Same chair and instant: one request at a time inside this process.
  const lockKey = `${request.staffId ?? `${request.serviceId}:any`}:${startsAt.toISOString()}`;

  return withSlotLock(lockKey, () => attemptHold(request, startsAt, now));
}

/**
 * One hold, retried when the database is busy.
 *
 * A deadlock, statement timeout or pool-acquisition timeout is not the
 * customer's fault and must not become a 500. Each retry re-reads
 * availability first: if another request won the slot meanwhile, the answer is
 * the normal 409 SLOT_TAKEN with alternatives instead of another insert.
 */
async function attemptHold(
  request: CreateHoldRequest,
  startsAt: Date,
  now: Date,
): Promise<ServiceResult<HoldResponse>> {
  const startsAtMs = startsAt.getTime();
  let sawTransientFailure = false;

  for (let attempt = 0; attempt < MAX_HOLD_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await sleep(retryDelayMs(attempt - 1));
    }

    const context = await loadBookingContext(
      request.serviceId,
      new Date(startsAtMs - 2 * DAY_MS),
      new Date(startsAtMs + 2 * DAY_MS),
      { additionalServices: request.additionalServices },
    );

    if (context.status === "error") {
      // Data failures surface as 503 BOOKING_UNAVAILABLE (pool timeout,
      // dropped connection). Retry those; anything else is a real answer.
      if (context.error.status === 503 && attempt < MAX_HOLD_ATTEMPTS - 1) {
        sawTransientFailure = true;
        continue;
      }

      return context;
    }

    const { service, settings } = context.data;
    const localDate = localDateKey(startsAt, settings.timeZone);

    if (localDate === null) {
      return internalError();
    }

    const availability = buildAvailability(
      context.data,
      { service: request.serviceId, from: localDate, to: localDate, staffId: request.staffId },
      now,
    );

    if (availability.status === "error") {
      return availability;
    }

    const assignment = findAssignment(availability.data, request, startsAtMs);

    if (assignment === null) {
      return slotTaken(availability.data, request, startsAt);
    }

    const guest = await ensureGuestCustomer();

    if (guest.status === "error") {
      if (attempt < MAX_HOLD_ATTEMPTS - 1) {
        sawTransientFailure = true;
        continue;
      }

      return unavailableError();
    }

    const holdExpiresAt = new Date(now.getTime() + settings.holdMinutes * MINUTE_MS);
    const blockedUntil = new Date(
      startsAtMs + (service.durationMinutes + settings.cleanupBufferMinutes) * MINUTE_MS,
    );

    let inserted: InsertHoldOutcome = { status: "error" };
    let manageToken = "";

    for (let tokenAttempt = 0; tokenAttempt < MAX_TOKEN_ATTEMPTS; tokenAttempt += 1) {
      manageToken = createManageToken();
      inserted = await insertHold({
        customerId: guest.data,
        staffId: assignment,
        startsAt: startsAt.toISOString(),
        blockedUntil: blockedUntil.toISOString(),
        durationMinutes: service.durationMinutes,
        pricePaise: service.pricePaise,
        holdExpiresAt: holdExpiresAt.toISOString(),
        manageTokenHash: hashManageToken(manageToken),
      });

      if (inserted.status !== "token_collision") {
        break;
      }
    }

    if (inserted.status === "conflict") {
      return slotTaken(availability.data, request, startsAt);
    }

    if (inserted.status === "transient") {
      // Re-read availability before the next attempt: the slot may have been
      // taken while this request was waiting, and then 409 is the right answer.
      sawTransientFailure = true;
      continue;
    }

    if (inserted.status !== "ok") {
      return internalError();
    }

    const appointmentId = inserted.id;
    const lines = (context.data.services ?? [service]).map((line) => ({
      appointmentId,
      serviceId: line.id,
      serviceName: line.name,
      pricePaise: line.pricePaise,
      durationMinutes: line.durationMinutes,
    }));
    const snapshot = await insertAppointmentService(lines);

    if (snapshot.status === "error") {
      // Do not leave a hold without its service snapshot.
      await deleteAppointment(inserted.id);
      return internalError();
    }

    return {
      status: "ok",
      data: {
        id: inserted.id,
        staffId: assignment,
        startsAt: startsAt.toISOString(),
        blockedUntil: blockedUntil.toISOString(),
        expiresAt: holdExpiresAt.toISOString(),
        pricePaise: service.pricePaise,
        durationMinutes: service.durationMinutes,
        manageToken,
      },
    };
  }

  return sawTransientFailure ? unavailableError() : internalError();
}

/** 409 with fresh alternatives for a slot that is no longer free. */
function slotTaken(
  availability: AvailabilityResponse,
  request: CreateHoldRequest,
  startsAt: Date,
): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("SLOT_TAKEN", "That time was just taken. Here are the latest times.", 409, {
      alternatives: alternativesFor(availability, request.staffId, startsAt),
    }),
  };
}

/** Short jittered backoff before the next hold attempt. */
function retryDelayMs(attempt: number): number {
  const base = 25 * 2 ** attempt;

  return base + Math.floor(Math.random() * base);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Releases a hold by id and manage token: held -> expired, the transition the
 * schema allows. Already-expired holds are idempotent; confirmed bookings are
 * not releasable here. A wrong token is answered exactly like an unknown id,
 * so the endpoint is not a token oracle.
 */
export async function releaseHold(
  id: string,
  manageToken: string,
): Promise<ServiceResult<ReleaseHoldResponse>> {
  if (!isUuid(id)) {
    return validationError("The hold id must be a uuid.");
  }

  if (manageToken.length === 0 || manageToken.length > MAX_TOKEN_LENGTH) {
    return {
      status: "error",
      error: serviceError("UNAUTHORIZED", "A manage token is required.", 401),
    };
  }

  const appointment = await findHoldAppointment(id);

  if (appointment.status === "error") {
    return internalError();
  }

  if (
    appointment.data === null ||
    !verifyManageToken(manageToken, appointment.data.manageTokenHash)
  ) {
    return holdNotFound();
  }

  if (appointment.data.status === "expired") {
    return { status: "ok", data: { id, status: "expired" } };
  }

  if (appointment.data.status !== "held") {
    return holdNotReleasable();
  }

  const expired = await expireHoldRow(id);

  if (expired.status === "error") {
    return internalError();
  }

  if (!expired.data) {
    // A concurrent request changed the row; report what is true now.
    const again = await findHoldAppointment(id);

    if (again.status === "ok" && again.data?.status === "expired") {
      return { status: "ok", data: { id, status: "expired" } };
    }

    return holdNotReleasable();
  }

  return { status: "ok", data: { id, status: "expired" } };
}

/** The barber for the requested slot, or null when it is no longer free. */
function findAssignment(
  availability: AvailabilityResponse,
  request: CreateHoldRequest,
  startsAtMs: number,
): string | null {
  if (request.staffId !== undefined) {
    const barber = availability.barbers.find((entry) => entry.staffId === request.staffId);

    if (!barber || !barber.slots.some((slot) => Date.parse(slot) === startsAtMs)) {
      return null;
    }

    return barber.staffId;
  }

  const entry = availability.anyBarber.find(
    (candidate) => Date.parse(candidate.startsAt) === startsAtMs,
  );

  return entry?.staffId ?? null;
}

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}

function unavailableError() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Booking is unavailable right now. Please try again later.",
      503,
    ),
  };
}

function holdNotFound() {
  return {
    status: "error" as const,
    error: serviceError("HOLD_NOT_FOUND", "This hold link is invalid or has expired.", 404),
  };
}

function holdNotReleasable() {
  return {
    status: "error" as const,
    error: serviceError("HOLD_NOT_RELEASABLE", "This hold can no longer be released.", 409),
  };
}
