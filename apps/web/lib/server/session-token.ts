import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isUuid } from "@/lib/server/validation";

/**
 * Customer session tokens for My bookings (Phase 3 T6).
 *
 * A signed, stateless bearer token: `v1.<payload>.<signature>`, where the
 * payload is base64url JSON and the signature is HMAC-SHA256 over
 * `v1.<payload>` with `SESSION_SECRET`. No account, password or cookie is
 * involved, and no database row is created per session.
 *
 * The payload carries an opaque customer id (`sub`), never the mobile number or
 * name, so a token that leaks from a browser history or log does not expose the
 * customer's phone number. It is short-lived (`SESSION_TOKEN_TTL_MINUTES`) and
 * cannot be edited: any change to the payload invalidates the signature.
 *
 * `SESSION_SECRET` is dedicated to this purpose; it is not shared with the job
 * runner or any payment/webhook secret (docs/SPEC.md §2 rule 8). A secret
 * shorter than 32 characters is treated as not configured rather than silently
 * weakening the signature. Both functions read the environment at call time so
 * tests can stub it.
 */

export const SESSION_TOKEN_VERSION = "v1";
export const SESSION_TOKEN_AUDIENCE = "customer_session";
/** Short-lived by design: the UI asks for a code again when it expires. */
export const SESSION_TOKEN_TTL_MINUTES = 60;

/** Longest token accepted from a client, before any parsing work. */
const MAX_TOKEN_LENGTH = 2048;
/** Clock skew allowance for `iat`, in seconds. */
const MAX_CLOCK_SKEW_SECONDS = 60;
const MIN_SECRET_LENGTH = 32;
const JTI_BYTES = 16;

export interface SessionPayload {
  /** The customer id. Opaque: the mobile is never in the token. */
  sub: string;
  /** Issued at, epoch seconds. */
  iat: number;
  /** Expires at, epoch seconds. */
  exp: number;
  /** Unique per token, so two sessions for one customer never look alike. */
  jti: string;
  /** The token is only valid for this audience. */
  aud: typeof SESSION_TOKEN_AUDIENCE;
}

export interface CreatedSessionToken {
  token: string;
  /** ISO instant, derived from the signed `exp` claim. */
  expiresAt: string;
  payload: SessionPayload;
}

/** A usable secret, or null when it is missing or too short. */
function readSessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET ?? "";

  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function sign(payloadPart: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`${SESSION_TOKEN_VERSION}.${payloadPart}`, "utf8")
    .digest("base64url");
}

/** A fresh signed token, or null when `SESSION_SECRET` is not configured. */
export function createSessionToken(input: {
  customerId: string;
  now: Date;
  ttlMinutes?: number;
}): CreatedSessionToken | null {
  if (!isUuid(input.customerId)) {
    return null;
  }

  const secret = readSessionSecret();

  if (secret === null) {
    return null;
  }

  const ttlMinutes = input.ttlMinutes ?? SESSION_TOKEN_TTL_MINUTES;
  const iat = Math.floor(input.now.getTime() / 1000);
  const exp = iat + Math.round(ttlMinutes * 60);
  const payload: SessionPayload = {
    sub: input.customerId,
    iat,
    exp,
    jti: randomBytes(JTI_BYTES).toString("base64url"),
    aud: SESSION_TOKEN_AUDIENCE,
  };
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const token = `${SESSION_TOKEN_VERSION}.${payloadPart}.${sign(payloadPart, secret)}`;

  return { token, expiresAt: new Date(exp * 1000).toISOString(), payload };
}

/**
 * The verified payload, or null. Checks the version, the HMAC in constant time,
 * the audience, the claim types and the expiry. Never throws: malformed input
 * is simply invalid.
 */
export function verifySessionToken(token: string, now: Date): SessionPayload | null {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }

  const secret = readSessionSecret();

  if (secret === null) {
    return null;
  }

  const parts = token.split(".");

  if (parts.length !== 3) {
    return null;
  }

  const version = parts[0] ?? "";
  const payloadPart = parts[1] ?? "";
  const signaturePart = parts[2] ?? "";

  if (version !== SESSION_TOKEN_VERSION || payloadPart === "" || signaturePart === "") {
    return null;
  }

  const expected = Buffer.from(sign(payloadPart, secret), "utf8");
  const actual = Buffer.from(signaturePart, "utf8");

  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const claims = parsed as Record<string, unknown>;
  const { sub, iat, exp, jti, aud } = claims;

  if (
    typeof sub !== "string" ||
    !isUuid(sub) ||
    typeof iat !== "number" ||
    !Number.isFinite(iat) ||
    typeof exp !== "number" ||
    !Number.isFinite(exp) ||
    typeof jti !== "string" ||
    jti.length === 0 ||
    aud !== SESSION_TOKEN_AUDIENCE
  ) {
    return null;
  }

  const nowSeconds = Math.floor(now.getTime() / 1000);

  if (exp <= nowSeconds) {
    return null;
  }

  // A token minted in the future is a sign of a wrong clock or tampering; a
  // small allowance keeps two servers in sync.
  if (iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
    return null;
  }

  return { sub, iat, exp, jti, aud: SESSION_TOKEN_AUDIENCE };
}
