import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Private feedback tokens (Phase 7 T3).
 *
 * A15 sends a feedback link with a random bearer token; only its SHA-256 hex
 * digest is stored (appointments.feedback_token_hash), like the manage token
 * (lib/server/manage-token.ts). 192 random bits make guessing hopeless, and a
 * fast hash is enough because the token is high-entropy - a leaked database
 * row cannot be replayed.
 *
 * Node's crypto module, so this runs in the Node.js runtime, not Edge.
 */

/** A fresh, unguessable token: 192 random bits, URL-safe. */
export function createFeedbackToken(): string {
  return randomBytes(24).toString("base64url");
}

/** The stored form of a token: its SHA-256 hex digest. */
export function hashFeedbackToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time comparison of a presented token with the stored digest. */
export function verifyFeedbackToken(token: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash.trim().toLowerCase(), "utf8");
  const actual = Buffer.from(hashFeedbackToken(token), "utf8");

  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** URL-safe token shape; anything else is rejected before a database read. */
export function isFeedbackTokenFormat(token: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(token);
}
