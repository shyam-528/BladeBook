/**
 * Outbox message policy (Phase 5 T1).
 *
 * Pure decisions the worker applies just before sending (docs/SPEC.md §2 rule
 * 4 and §8):
 * - booking/transactional messages need the `booking_messages` opt-in;
 * - marketing needs its own `marketing_messages` opt-in, is never sent in
 *   quiet hours (9 PM - 9 AM shop time) and is capped at 2 per customer per
 *   shop-local month.
 *
 * A revoked consent (including a WhatsApp STOP, which must revoke
 * `marketing_messages`) therefore blocks the very next send. `now` is an input
 * so the rules are deterministic and testable.
 */

import { hourInZone, localDateKey } from "@/lib/datetime";

export const QUIET_HOURS_START = 21;
export const QUIET_HOURS_END = 9;
export const MARKETING_MESSAGES_PER_MONTH = 2;

export type MessageKind = "utility" | "marketing";

export interface ConsentState {
  type: string;
  granted: boolean;
}

export type ConsentDecision =
  | { status: "send" }
  /** Do not send now; the row is rescheduled to the next allowed time. */
  | { status: "quiet_hours" }
  /** Do not send; the message is dropped with a recorded reason. */
  | { status: "blocked"; reason: "booking_consent_missing" | "marketing_consent_missing" | "marketing_cap_reached" };

/** True between 9 PM and 9 AM in the shop zone (inclusive start, exclusive end). */
export function isQuietHours(instant: Date, timeZone: string): boolean {
  const hour = hourInZone(instant, timeZone);

  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

/** The next moment quiet hours end (9 AM shop time), at least one minute later. */
export function nextAllowedTime(instant: Date, timeZone: string): Date {
  const hour = hourInZone(instant, timeZone);

  if (hour >= QUIET_HOURS_START) {
    // After 9 PM: 9 AM tomorrow. Asia/Kolkata has no DST; a generic zone shift
    // can still move the wall clock by an hour, which only makes the target
    // approximate - the worker re-checks quiet hours when the row is due.
    const hoursUntilNine = 24 - hour + QUIET_HOURS_END;
    return new Date(instant.getTime() + hoursUntilNine * 3_600_000);
  }

  if (hour < QUIET_HOURS_END) {
    // After midnight: 9 AM today.
    return new Date(instant.getTime() + (QUIET_HOURS_END - hour) * 3_600_000);
  }

  return instant;
}

/** Sends in the same shop-local calendar month as `now`. */
export function marketingSendsThisMonth(
  sentAt: readonly string[],
  now: Date,
  timeZone: string,
): number {
  const month = localDateKey(now, timeZone)?.slice(0, 7);

  if (month === undefined) {
    return 0;
  }

  let count = 0;

  for (const instant of sentAt) {
    if (localDateKey(instant, timeZone)?.startsWith(`${month}-`) === true) {
      count += 1;
    }
  }

  return count;
}

function hasConsent(consents: readonly ConsentState[], type: string): boolean {
  return consents.some((consent) => consent.type === type && consent.granted);
}

/**
 * The one policy decision before a send.
 *
 * `marketingSentAt` is the customer's marketing sends in the recent window
 * (the worker asks for the last 31 days); the month filter happens here.
 */
export function decideMessagePolicy(input: {
  messageKind: MessageKind;
  consents: readonly ConsentState[];
  now: Date;
  timeZone: string;
  marketingSentAt: readonly string[];
}): ConsentDecision {
  if (input.messageKind === "utility") {
    return hasConsent(input.consents, "booking_messages")
      ? { status: "send" }
      : { status: "blocked", reason: "booking_consent_missing" };
  }

  if (!hasConsent(input.consents, "marketing_messages")) {
    return { status: "blocked", reason: "marketing_consent_missing" };
  }

  if (isQuietHours(input.now, input.timeZone)) {
    return { status: "quiet_hours" };
  }

  if (
    marketingSendsThisMonth(input.marketingSentAt, input.now, input.timeZone) >=
    MARKETING_MESSAGES_PER_MONTH
  ) {
    return { status: "blocked", reason: "marketing_cap_reached" };
  }

  return { status: "send" };
}
