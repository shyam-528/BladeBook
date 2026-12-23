import { addDays } from "@/lib/datetime";

import { can, hasOwnStaffScope } from "./permissions";
import type { StaffRole } from "./roles";

/**
 * Pure rules for the Today screen (docs/SPEC.md §10, docs/UX-JOURNEYS.md §6.1).
 *
 * No database, network or framework imports: the role matrix, the status
 * transitions, the no-show grace and the shop-day window are decided here so
 * every branch is unit testable. The server actions and services resolve the
 * facts (who is signed in, what the appointment says) and apply these rules.
 */

/**
 * The shop's display zone (docs/AGENTS.md). Timestamps stay UTC everywhere;
 * this constant is only used to turn a calendar day into a UTC range and to
 * format times for staff.
 */
export const SHOP_TIME_ZONE = "Asia/Kolkata";

/** Default late-arrival grace (SPEC §6, UX §6.1): no-show is a staff decision after it. */
export const NO_SHOW_GRACE_MINUTES = 10;

export type AppointmentStatus =
  | "held"
  | "confirmed"
  | "checked_in"
  | "in_service"
  | "completed"
  | "expired"
  | "cancelled"
  | "no_show";

export type WalkinStatus =
  "waiting" | "called" | "in_service" | "completed" | "cancelled" | "no_show";

// ---------------------------------------------------------------------------
// Role matrix (docs/UX-JOURNEYS.md §6.0)
// ---------------------------------------------------------------------------

/** Owner and receptionist see every barber's column; a barber only their own. */
export function canViewAllBarbers(role: StaffRole): boolean {
  return can(role, "today.view_all_barbers");
}

/** Phone bookings and walk-in management are front-desk work, never the barber's. */
export function canCreatePhoneBooking(role: StaffRole): boolean {
  return can(role, "today.phone_booking");
}

export function canManageWalkinQueue(role: StaffRole): boolean {
  return can(role, "today.walkin_manage");
}

/**
 * Whether this staff member may change the progress of one appointment.
 * Owner and receptionist may act on any; a barber only on their own chair.
 */
export function canActOnAppointment(
  role: StaffRole,
  actorStaffId: string,
  appointmentStaffId: string,
): boolean {
  if (!can(role, "today.appointment_status")) {
    return false;
  }

  // The rule's own-staff scope limits a role that cannot see every barber;
  // owner and receptionist hold today.view_all_barbers, so they act on any.
  if (hasOwnStaffScope("today.appointment_status") && !canViewAllBarbers(role)) {
    return actorStaffId === appointmentStaffId;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Appointment progress
// ---------------------------------------------------------------------------

/** The four desk actions. Every one maps to a database status transition. */
export const APPOINTMENT_ACTIONS = ["check_in", "start", "complete", "no_show"] as const;

export type AppointmentAction = (typeof APPOINTMENT_ACTIONS)[number];

export function isAppointmentAction(value: unknown): value is AppointmentAction {
  return typeof value === "string" && (APPOINTMENT_ACTIONS as readonly string[]).includes(value);
}

/** The status each action writes. */
export const APPOINTMENT_ACTION_TARGET: Record<AppointmentAction, AppointmentStatus> = {
  check_in: "checked_in",
  start: "in_service",
  complete: "completed",
  no_show: "no_show",
};

/**
 * The statuses each action may start from. This mirrors the database
 * status-flow trigger (supabase/migrations/20261209090300_booking.sql): the
 * trigger is the final authority, this list only lets the UI explain the
 * action before the write.
 */
export const APPOINTMENT_ACTION_FROM: Record<AppointmentAction, readonly AppointmentStatus[]> = {
  check_in: ["confirmed"],
  start: ["checked_in"],
  complete: ["in_service"],
  no_show: ["confirmed", "checked_in"],
};

export type AppointmentActionDecision =
  | { outcome: "ok"; to: AppointmentStatus }
  /** A retry of an action that already happened: success without a write. */
  | { outcome: "already"; to: AppointmentStatus }
  | { outcome: "denied" }
  | { outcome: "invalid"; current: AppointmentStatus }
  | { outcome: "too_early"; notBefore: string };

/**
 * Decides one progress action. Order matters:
 *   1. permission (never reveal another barber's row state),
 *   2. idempotent retry,
 *   3. the status flow,
 *   4. the no-show grace (a staff decision is only allowed after it).
 */
export function decideAppointmentAction(input: {
  action: AppointmentAction;
  currentStatus: AppointmentStatus;
  role: StaffRole;
  actorStaffId: string;
  appointmentStaffId: string;
  startsAt: string;
  now: Date;
  graceMinutes?: number;
}): AppointmentActionDecision {
  if (!canActOnAppointment(input.role, input.actorStaffId, input.appointmentStaffId)) {
    return { outcome: "denied" };
  }

  const to = APPOINTMENT_ACTION_TARGET[input.action];

  if (input.currentStatus === to) {
    return { outcome: "already", to };
  }

  if (!APPOINTMENT_ACTION_FROM[input.action].includes(input.currentStatus)) {
    return { outcome: "invalid", current: input.currentStatus };
  }

  if (input.action === "no_show") {
    const startsMs = Date.parse(input.startsAt);
    const graceMs = (input.graceMinutes ?? NO_SHOW_GRACE_MINUTES) * 60_000;

    if (!Number.isFinite(startsMs)) {
      return { outcome: "invalid", current: input.currentStatus };
    }

    const notBeforeMs = startsMs + graceMs;

    if (input.now.getTime() < notBeforeMs) {
      return { outcome: "too_early", notBefore: new Date(notBeforeMs).toISOString() };
    }
  }

  return { outcome: "ok", to };
}

/** True when a confirmed appointment is past its grace window with no check-in. */
export function needsAttention(input: {
  status: AppointmentStatus;
  startsAt: string;
  now: Date;
  graceMinutes?: number;
}): boolean {
  if (input.status !== "confirmed") {
    return false;
  }

  const startsMs = Date.parse(input.startsAt);

  if (!Number.isFinite(startsMs)) {
    return false;
  }

  return input.now.getTime() >= startsMs + (input.graceMinutes ?? NO_SHOW_GRACE_MINUTES) * 60_000;
}

// ---------------------------------------------------------------------------
// Walk-in queue
// ---------------------------------------------------------------------------

export const WALKIN_ACTIONS = ["call_next", "start", "complete", "remove", "no_show"] as const;

export type WalkinAction = (typeof WALKIN_ACTIONS)[number];

export function isWalkinAction(value: unknown): value is WalkinAction {
  return typeof value === "string" && (WALKIN_ACTIONS as readonly string[]).includes(value);
}

/** Status transitions for the entry-specific walk-in actions. */
export const WALKIN_TRANSITIONS: Record<
  Exclude<WalkinAction, "call_next">,
  { from: readonly WalkinStatus[]; to: WalkinStatus }
> = {
  start: { from: ["waiting", "called"], to: "in_service" },
  complete: { from: ["in_service"], to: "completed" },
  remove: { from: ["waiting", "called", "in_service"], to: "cancelled" },
  no_show: { from: ["waiting", "called"], to: "no_show" },
};

export type WalkinActionDecision =
  | { outcome: "ok"; from: readonly WalkinStatus[]; to: WalkinStatus }
  | { outcome: "already"; to: WalkinStatus }
  | { outcome: "invalid"; current: WalkinStatus };

export function decideWalkinAction(
  action: Exclude<WalkinAction, "call_next">,
  current: WalkinStatus,
): WalkinActionDecision {
  const rule = WALKIN_TRANSITIONS[action];

  if (current === rule.to) {
    return { outcome: "already", to: rule.to };
  }

  if (!rule.from.includes(current)) {
    return { outcome: "invalid", current };
  }

  return { outcome: "ok", from: rule.from, to: rule.to };
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

/** Last four digits only: staff can recognise a customer without exposing the number. */
export function maskMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, "");

  if (digits.length === 0) {
    return "•••••";
  }

  return `+91 ••••• ${digits.slice(-4)}`;
}

export interface DayWindow {
  dateKey: string;
  /** UTC ISO instant of local midnight. */
  startsAt: string;
  /** UTC ISO instant of the next local midnight (exclusive). */
  endsAt: string;
}

function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallParts(instant: Date, timeZone: string): WallParts | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(instant);

    const part = (type: Intl.DateTimeFormatPartTypes): number => {
      const value = parts.find((entry) => entry.type === type)?.value ?? "";
      const parsed = Number.parseInt(value, 10);

      return Number.isFinite(parsed) ? parsed : NaN;
    };

    const result = {
      year: part("year"),
      month: part("month"),
      day: part("day"),
      hour: part("hour"),
      minute: part("minute"),
      second: part("second"),
    };

    return Object.values(result).every(Number.isFinite) ? result : null;
  } catch {
    return null;
  }
}

/**
 * A wall-clock time in the shop's zone as an epoch instant, or null.
 *
 * The zone offset is measured with Intl instead of assumed: a UTC guess is
 * corrected by the difference between the zone's wall clock at that instant
 * and the requested one. Kolkata has no DST, so one correction is exact and
 * the second pass only keeps the helper honest for other zones.
 */
export function zonedWallTimeToInstant(
  dateKey: string,
  timeText: string,
  timeZone: string = SHOP_TIME_ZONE,
): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeText.trim());

  if (!isDateKey(dateKey) || match === null) {
    return null;
  }

  const target = Date.parse(`${dateKey}T${timeText.trim()}:00.000Z`);

  if (!Number.isFinite(target)) {
    return null;
  }

  let guess = target;

  for (let pass = 0; pass < 2; pass += 1) {
    const parts = wallParts(new Date(guess), timeZone);

    if (parts === null) {
      return null;
    }

    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );

    guess += target - asUtc;
  }

  const check = wallParts(new Date(guess), timeZone);

  if (check === null) {
    return null;
  }

  return check.year === Number(dateKey.slice(0, 4)) &&
    check.month === Number(dateKey.slice(5, 7)) &&
    check.day === Number(dateKey.slice(8, 10)) &&
    check.hour === Number(timeText.slice(0, 2)) &&
    check.minute === Number(timeText.slice(3, 5))
    ? guess
    : null;
}

/** The UTC range of one shop-local calendar day, or null for an invalid day. */
export function dayWindow(dateKey: string, timeZone: string = SHOP_TIME_ZONE): DayWindow | null {
  const starts = zonedWallTimeToInstant(dateKey, "00:00", timeZone);
  const ends = zonedWallTimeToInstant(addDays(dateKey, 1), "00:00", timeZone);

  if (starts === null || ends === null || ends <= starts) {
    return null;
  }

  return {
    dateKey,
    startsAt: new Date(starts).toISOString(),
    endsAt: new Date(ends).toISOString(),
  };
}
