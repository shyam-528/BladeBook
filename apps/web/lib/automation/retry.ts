/**
 * Outbox retry timing (Phase 5 T1).
 *
 * Exponential backoff after a failed send: 1 minute, 2 minutes, 4 minutes ...
 * capped at 1 hour. `max_attempts` is the total attempt budget (the schema
 * default is 4: the first send plus the 3 retries of docs/SPEC.md §8), so the
 * last failure is a dead letter. Pure and deterministic: the caller passes
 * the attempt number.
 */

export const RETRY_BASE_SECONDS = 60;
export const RETRY_MAX_SECONDS = 3_600;

/** Delay before the next attempt after attempt `attempt` (1-based) failed. */
export function retryDelaySeconds(attempt: number): number {
  const safe = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const delay = RETRY_BASE_SECONDS * 2 ** Math.min(safe - 1, 20);

  return Math.min(delay, RETRY_MAX_SECONDS);
}

/** When the row is due again after a failed attempt. */
export function nextAttemptAt(now: Date, attempt: number): Date {
  return new Date(now.getTime() + retryDelaySeconds(attempt) * 1_000);
}
