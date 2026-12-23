/**
 * Outbox payload scrubbing (Phase 5 T7).
 *
 * Pure and deterministic, with no database or environment access, so the
 * worker, the data layer and their tests all share one implementation.
 *
 * Returns a copy of an outbox payload with raw manage-token material
 * removed. A1's `calendar_line` embeds `?token=<raw manage token>` so the
 * customer can open the calendar file; that value is needed until the
 * worker has made its final send decision, but it must not be *retained* on
 * a terminal row (sent/failed/skipped/cancelled): the row then sits in the
 * database and the delivery log indefinitely. Any key naming a token, any
 * `token=` query value and any `/feedback/<token>` path segment in a string
 * is redacted; nested objects/arrays are scrubbed recursively.
 * `calendar_line` becomes empty (its enqueue-time "no token known" value)
 * rather than a placeholder the template might print.
 *
 * Residual risk (documented in lib/server/booking-automation.ts): a
 * pending/processing/backoff row still carries the token, because a retry
 * must still be able to send it. Scrubbing is therefore applied at every
 * terminal transition, never at enqueue time.
 */
export function scrubOutboxPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(payload)) {
    if (key === "calendar_line") {
      scrubbed[key] = "";
    } else if (/token/i.test(key)) {
      scrubbed[key] = value === "" || value === null || value === undefined ? value : "[redacted]";
    } else {
      scrubbed[key] = scrubPayloadValue(value);
    }
  }

  return scrubbed;
}

function scrubPayloadValue(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/([?&]token=)[^&\s"']+/gi, "$1[redacted]")
      // A15's private feedback link: the token is a path segment.
      .replace(/(\/feedback\/)[A-Za-z0-9_-]{8,}/g, "$1[redacted]");
  }

  if (Array.isArray(value)) {
    return value.map(scrubPayloadValue);
  }

  if (typeof value === "object" && value !== null) {
    return scrubOutboxPayload(value as Record<string, unknown>);
  }

  return value;
}
