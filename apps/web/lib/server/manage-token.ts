import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Manage tokens for holds and bookings (Phase 3 T2/T3).
 *
 * The raw token is returned to the client once and never stored: only its
 * SHA-256 hex digest is kept in `appointments.manage_token_hash`
 * (docs/SPEC.md §2 rule 8; Phase 3 developer decisions in docs/PROGRESS.md).
 * A leaked database row therefore cannot be replayed.
 *
 * 192 random bits make guessing hopeless; a fast hash is enough because the
 * token is high-entropy. Node's crypto module is used, so this runs in the
 * Node.js runtime (the Next.js default for route handlers), not Edge.
 */

/** A fresh, unguessable token: 192 random bits, URL-safe. */
export function createManageToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * A deterministic manage token for a waitlist claim.
 *
 * The claim token is already a bearer secret the customer holds, and only its
 * digest is stored. Deriving the manage token from it (bound to the offered
 * appointment) means a retried claim - for example after the response was
 * lost - can hand back the same manage link without ever storing the raw
 * token, and the customer who claims always has a retrievable path to their
 * booking. It is unguessable without the claim token, like the claim itself.
 */
export function deriveManageToken(claimToken: string, appointmentId: string): string {
  return createHmac("sha256", claimToken)
    .update(`waitlist-manage:${appointmentId}`, "utf8")
    .digest("base64url");
}

/** The stored form of a token: its SHA-256 hex digest. */
export function hashManageToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time comparison of a presented token with the stored digest. */
export function verifyManageToken(token: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash.trim().toLowerCase(), "utf8");
  const actual = Buffer.from(hashManageToken(token), "utf8");

  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
