/**
 * Loyalty and referral rules (Phase 7 T2, docs/SPEC.md §7 A20/A21).
 *
 * Pure and deterministic like the other domain modules (docs/SPEC.md §4): no
 * clock read, no network and no database. Entries are the append-only
 * `loyalty_ledger` rows, already mapped to camelCase by the data layer, so the
 * same rules run in the server services and their tests.
 *
 * ## Ledger semantics
 *
 * - `earn`: one completed visit, +1 stamp (the unique index on
 *   (customer, appointment, kind) makes it once per visit).
 * - `redeem`: a reward was issued at every 10th stamp, -10 points. The reward
 *   is recorded on the 10th visit's appointment, so a replay cannot issue it
 *   twice either.
 * - `adjust`: a referral credit or a manual correction. It changes the point
 *   balance but never counts as a visit or as a reward.
 * - `expire`: points that aged out.
 *
 * Stamps shown to the customer are visits since the last reward
 * (`earn - 10 * redeem`), not the point sum: a referral bonus must not push
 * someone to a reward they did not earn by visiting.
 */

export const LOYALTY_STAMPS_PER_REWARD = 10;

/**
 * Points each side gets when a referral qualifies. SPEC names no number and
 * docs/SHOP.md leaves it blank, so this is a small placeholder default: it is
 * an open question for the owner, not a shop fact.
 */
export const REFERRAL_REWARD_POINTS = 5;

export type LoyaltyEntryKind = "earn" | "redeem" | "adjust" | "expire";

export interface LoyaltyEntry {
  id: string;
  kind: LoyaltyEntryKind;
  points: number;
  reason: string | null;
  appointmentId: string | null;
  createdAt: string;
}

export interface LoyaltySummary {
  /** Sum of every entry's points (earn, redeem, adjust, expire). */
  balance: number;
  /** Visits since the last reward, 0..LOYALTY_STAMPS_PER_REWARD. */
  stamps: number;
  stampsRequired: number;
  /** Completed visits ever credited. */
  lifetimeVisits: number;
  /** Rewards issued (redeem entries). */
  rewardsEarned: number;
  /** Newest first. */
  recent: LoyaltyEntry[];
}

function toPoints(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

/** Counts entries of one kind; malformed rows are ignored. */
export function countEntries(entries: readonly LoyaltyEntry[], kind: LoyaltyEntryKind): number {
  return entries.reduce((count, entry) => (entry.kind === kind ? count + 1 : count), 0);
}

/** Orders entries oldest first; ties by id so the order is deterministic. */
function oldestFirst(entries: readonly LoyaltyEntry[]): LoyaltyEntry[] {
  return [...entries].sort(
    (a, b) =>
      (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0) || a.id.localeCompare(b.id),
  );
}

/**
 * The summary shown on My bookings: the server count, never one computed in
 * the browser.
 */
export function summariseLoyalty(
  entries: readonly LoyaltyEntry[],
  recentLimit = 10,
): LoyaltySummary {
  const balance = entries.reduce((sum, entry) => sum + toPoints(entry.points), 0);
  const lifetimeVisits = countEntries(entries, "earn");
  const rewardsEarned = countEntries(entries, "redeem");
  const stamps = Math.max(
    0,
    Math.min(LOYALTY_STAMPS_PER_REWARD, lifetimeVisits - rewardsEarned * LOYALTY_STAMPS_PER_REWARD),
  );

  return {
    balance,
    stamps,
    stampsRequired: LOYALTY_STAMPS_PER_REWARD,
    lifetimeVisits,
    rewardsEarned,
    recent: [...entries]
      .sort(
        (a, b) =>
          (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) ||
          b.id.localeCompare(a.id),
      )
      .slice(0, Math.max(0, recentLimit)),
  };
}

/**
 * The earn entry whose visit completed a stamp card and has no reward yet, or
 * null. This is what makes the reward self-healing: it is derived from the
 * ledger itself, so a crash between the earn and the redeem insert is repaired
 * by the next pass instead of losing the reward.
 */
export function rewardVisitAppointmentId(entries: readonly LoyaltyEntry[]): string | null {
  const earnEntries = oldestFirst(entries).filter((entry) => entry.kind === "earn");
  const rewardsEarned = countEntries(entries, "redeem");
  const targetIndex = (rewardsEarned + 1) * LOYALTY_STAMPS_PER_REWARD - 1;
  const target = earnEntries[targetIndex];

  return target?.appointmentId ?? null;
}

/**
 * Whether a completed appointment is a paid visit: the appointment is
 * completed and its money is settled. Online money must be captured (a
 * refunded or failed payment is not a paid visit); a booking with no payment
 * row is the default pay-at-shop flow, where the desk collects at completion.
 */
export function isPaidVisit(input: {
  status: string;
  paymentStatuses: readonly string[];
}): boolean {
  if (input.status !== "completed") {
    return false;
  }

  if (input.paymentStatuses.length === 0) {
    return true;
  }

  return input.paymentStatuses.some(
    (status) => status === "captured" || status === "partially_refunded",
  );
}
