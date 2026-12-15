/**
 * Pure customer policies (Phase 3, A8).
 *
 * Domain code is deterministic: no clock reads, no network and no database
 * (docs/SPEC.md §4). The caller passes the customer's no-show timestamps, the
 * editable settings and the current time, so the rule is unit-testable.
 *
 * A8 (SPEC §7): a second no-show in 90 days makes the next booking require a
 * deposit (₹100 by default). The deposit itself is charged in Phase 4; this
 * module only decides whether it is due.
 */

const DAY_MS = 86_400_000;

/**
 * The appointment statuses that still occupy a chair and count as an upcoming
 * booking (the same predicate as the database's no_double_booking constraint,
 * SPEC §5).
 */
export const UPCOMING_BOOKING_STATUSES = ["held", "confirmed", "checked_in", "in_service"] as const;

/** The fields the upcoming-booking limit reads from an appointment. */
export interface UpcomingAppointment {
  id: string;
  status: string;
  /** ISO instant. */
  startsAt: string;
  /** ISO instant; only meaningful while the row is `held`. */
  holdExpiresAt: string | null;
}

/**
 * Counts a customer's active upcoming appointments (SPEC §6: at most 2 per
 * mobile number by default).
 *
 * A row counts when its status occupies a chair, it starts at or after `now`,
 * and - for a hold - it has not expired yet. Past, cancelled, completed,
 * no-show and expired-hold rows never count. The appointment being confirmed
 * is excluded by id so a hold never counts against itself.
 */
export function countUpcomingBookings(
  appointments: readonly UpcomingAppointment[],
  now: Date,
  excludeAppointmentId?: string,
): number {
  const nowMs = now.getTime();

  if (!Number.isFinite(nowMs)) {
    return 0;
  }

  const statuses = new Set<string>(UPCOMING_BOOKING_STATUSES);
  let count = 0;

  for (const appointment of appointments) {
    if (appointment.id === excludeAppointmentId) {
      continue;
    }

    if (!statuses.has(appointment.status)) {
      continue;
    }

    const startsMs = Date.parse(appointment.startsAt);

    if (!Number.isFinite(startsMs) || startsMs < nowMs) {
      continue;
    }

    if (appointment.status === "held" && appointment.holdExpiresAt !== null) {
      const expiresMs = Date.parse(appointment.holdExpiresAt);

      if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
        continue;
      }
    }

    count += 1;
  }

  return count;
}

/** The editable settings the deposit rule reads (SPEC §6). */
export interface DepositPolicySettings {
  /** No-shows inside the window that make a deposit required. Default 2. */
  depositAfterNoShows: number;
  /** Lookback window in days. Default 90. */
  noShowWindowDays: number;
  /** Deposit amount in integer paise. Default 10000 (₹100). */
  depositPaise: number;
}

export interface DepositDecision {
  /** True when this customer's next booking needs a deposit. */
  depositRequired: boolean;
  /** Amount due in paise when required, 0 otherwise. */
  depositPaise: number;
  /** No-shows counted inside the window (for the UI and the audit trail). */
  noShowsInWindow: number;
}

export const NO_DEPOSIT: DepositDecision = {
  depositRequired: false,
  depositPaise: 0,
  noShowsInWindow: 0,
};

/**
 * Decides whether the next booking needs a deposit.
 *
 * - A timestamp counts when it is a real instant, not in the future, and not
 *   older than `noShowWindowDays`. The window edges are inclusive: a no-show
 *   exactly `noShowWindowDays` ago still counts.
 * - Malformed timestamps are ignored; a malformed `now` means no deposit.
 * - The threshold is clamped to at least 1 so a misconfigured 0 can never
 *   charge every customer.
 */
export function decideDeposit(
  noShowTimestamps: readonly (Date | string)[],
  settings: DepositPolicySettings,
  now: Date,
): DepositDecision {
  const nowMs = now.getTime();

  if (!Number.isFinite(nowMs)) {
    return NO_DEPOSIT;
  }

  const threshold = Math.max(1, Math.floor(settings.depositAfterNoShows));
  const windowDays = Math.max(0, settings.noShowWindowDays);
  const windowStartMs = nowMs - windowDays * DAY_MS;

  let noShowsInWindow = 0;

  for (const value of noShowTimestamps) {
    const time = value instanceof Date ? value.getTime() : Date.parse(value);

    if (!Number.isFinite(time) || time > nowMs || time < windowStartMs) {
      continue;
    }

    noShowsInWindow += 1;
  }

  const depositRequired = noShowsInWindow >= threshold;
  const amount = Math.max(0, Math.floor(settings.depositPaise));

  return {
    depositRequired,
    depositPaise: depositRequired ? amount : 0,
    noShowsInWindow,
  };
}
