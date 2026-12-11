import { expireStaleHolds } from "@/lib/data/booking";

/**
 * A5 hold expiry (Phase 3 T4).
 *
 * Releases every held appointment whose hold expired: the row becomes
 * `expired`, the side exit the status flow allows, so the chair is free again
 * and the hold stops counting as a booking.
 *
 * Safe to call concurrently and from several requests: the underlying update
 * is one statement filtered on `status = 'held'`, so a row can only be
 * transitioned once and a second run simply matches nothing. Failures are
 * swallowed (returns 0): this is opportunistic housekeeping, never a reason
 * to fail an availability or hold request. The scheduled job runner in Phase 5
 * will call the same function on a timer.
 */
export async function releaseExpiredHolds(now: Date = new Date()): Promise<number> {
  const released = await expireStaleHolds(now.toISOString());

  return released.status === "ok" ? released.data : 0;
}
