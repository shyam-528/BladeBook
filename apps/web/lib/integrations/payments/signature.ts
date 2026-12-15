/**
 * Signature primitives shared by the payment adapters (Phase 4, T1).
 *
 * Razorpay signs with HMAC-SHA256: hex for webhooks (raw body, webhook secret)
 * and hex for payment-link callbacks (`a|b|c|d` payload, key secret). The
 * comparison is constant time and rejects anything that is not hex, so a
 * malformed signature can never accidentally match.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/** Lowercase hex HMAC-SHA256 of `payload` with `secret`. */
export function hmacSha256Hex(payload: string | Buffer, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Constant-time comparison of two hex digests. False for a missing, empty,
 * non-hex or odd-length value.
 */
export function safeEqualHex(expectedHex: string, receivedHex: string | null): boolean {
  if (receivedHex === null || receivedHex.length === 0 || receivedHex.length % 2 !== 0) {
    return false;
  }

  if (!/^[0-9a-f]+$/i.test(receivedHex)) {
    return false;
  }

  const expected = Buffer.from(expectedHex, "hex");
  const received = Buffer.from(receivedHex, "hex");

  return expected.length === received.length && timingSafeEqual(expected, received);
}
