import { randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import {
  countRecentOtpRequests,
  countRecentOtpRequestsByIp,
  findLatestActiveOtp,
  getSecuritySettings,
  incrementOtpAttempts,
  insertOtpCode,
  invalidateActiveOtps,
  markOtpConsumed,
} from "@/lib/data/otp";
import { otpDeliveryAvailable, sendOtpMessage } from "@/lib/integrations/notifier";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { OTP_PURPOSE_BOOKING, type OtpPurpose } from "@/lib/server/otp-purpose";
import { normalizeIndianMobile } from "@/lib/server/validation";

/**
 * Mobile OTP (Phase 3 T3, extended by T6).
 *
 * - A 6-digit code comes from crypto.randomInt.
 * - Only a salted scrypt digest is stored. A 6-digit code has little entropy,
 *   so the digest is defence in depth; expiry, attempt limits and rate limits
 *   are the real protection.
 * - Codes expire after `otp_ttl_minutes` and die after `otp_max_attempts`
 *   wrong tries. A new request invalidates the earlier unused codes for the
 *   same purpose (a booking code and a sign-in code never share a slot).
 * - Only the development response carries `devCode`. Never log the code.
 */

/** Booking confirmation, the original T3 purpose. */
export const OTP_PURPOSE = OTP_PURPOSE_BOOKING;
export const OTP_CODE_PATTERN = /^\d{6}$/;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_SCHEME = "scrypt";

/** A uniform 6-digit code, including leading zeros. */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** Salted scrypt digest, stored as `scrypt:<salt hex>:<hash hex>`. */
export function hashOtpCode(code: string): string {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = scryptSync(code, salt, SCRYPT_KEY_LENGTH);

  return `${SCRYPT_SCHEME}:${salt.toString("hex")}:${derived.toString("hex")}`;
}

/** Constant-time check of a presented code against a stored digest. */
export function verifyOtpCode(code: string, stored: string): boolean {
  const [scheme, saltHex, hashHex, ...rest] = stored.split(":");

  if (scheme !== SCRYPT_SCHEME || !saltHex || !hashHex || rest.length > 0) {
    return false;
  }

  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(code, Buffer.from(saltHex, "hex"), SCRYPT_KEY_LENGTH);

    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export interface OtpRequestInput {
  mobile: string;
  ip: string | null;
  /** Defaults to `booking`; `session` is used by My bookings sign-in. */
  purpose?: OtpPurpose;
}

export interface OtpRequestResponse {
  sent: true;
  expiresAt: string;
  /** Development only; never present in production. */
  devCode?: string;
}

export async function requestOtp(
  input: OtpRequestInput,
  now: Date = new Date(),
): Promise<ServiceResult<OtpRequestResponse>> {
  const mobile = normalizeIndianMobile(input.mobile);

  if (mobile === null) {
    return validationError("Enter a valid Indian mobile number.");
  }

  // Do not invalidate an earlier code or consume a rate-limit slot if delivery is offline.
  if (!otpDeliveryAvailable()) return unavailableError();

  const settings = await getSecuritySettings();

  if (settings.status === "error") {
    return unavailableError();
  }

  const sinceIso = new Date(now.getTime() - HOUR_MS).toISOString();
  const byMobile = await countRecentOtpRequests(mobile, sinceIso);
  const byIp =
    input.ip === null
      ? ({ status: "ok", data: 0 } as const)
      : await countRecentOtpRequestsByIp(input.ip, sinceIso);

  if (byMobile.status === "error" || byIp.status === "error") {
    return unavailableError();
  }

  if (
    byMobile.data >= settings.data.otpRateLimitPerHour ||
    byIp.data >= settings.data.otpRateLimitPerHour
  ) {
    return {
      status: "error",
      error: serviceError("RATE_LIMITED", "Too many code requests. Please try again later.", 429),
    };
  }

  const code = generateOtpCode();
  const expiresAt = new Date(now.getTime() + settings.data.otpTtlMinutes * MINUTE_MS);
  const purpose = input.purpose ?? OTP_PURPOSE;

  // Only the newest code for this purpose should work. A booking code and a
  // sign-in code stay independent, and neither can be used for the other.
  await invalidateActiveOtps(mobile, purpose, now.toISOString());

  const inserted = await insertOtpCode({
    mobile,
    codeHash: hashOtpCode(code),
    purpose,
    expiresAt: expiresAt.toISOString(),
    maxAttempts: settings.data.otpMaxAttempts,
    ip: input.ip,
  });

  if (inserted.status === "error") {
    return internalError();
  }

  try {
    await sendOtpMessage({ mobile, code });
  } catch {
    await markOtpConsumed(inserted.data, settings.data.otpMaxAttempts, now.toISOString());
    return unavailableError();
  }

  const data: OtpRequestResponse = { sent: true, expiresAt: expiresAt.toISOString() };

  if (process.env.NODE_ENV === "development") {
    data.devCode = code;
  }

  return { status: "ok", data };
}

export interface CheckedOtp {
  otpId: string;
  maxAttempts: number;
}

/**
 * Checks the latest unused code without consuming it: the caller consumes it
 * only once the action it authorises has succeeded. A wrong code counts an
 * attempt immediately.
 */
export async function checkOtpCode(
  mobileInput: string,
  code: string,
  now: Date = new Date(),
  purpose: OtpPurpose = OTP_PURPOSE,
): Promise<ServiceResult<CheckedOtp>> {
  const mobile = normalizeIndianMobile(mobileInput);

  if (mobile === null || !OTP_CODE_PATTERN.test(code)) {
    return otpInvalid();
  }

  const otp = await findLatestActiveOtp(mobile, purpose);

  if (otp.status === "error") {
    return unavailableError();
  }

  if (otp.data === null) {
    return otpInvalid();
  }

  const record = otp.data;
  const expiresMs = Date.parse(record.expiresAt);

  if (Number.isNaN(expiresMs) || expiresMs <= now.getTime()) {
    return otpExpired();
  }

  if (record.attempts >= record.maxAttempts) {
    return otpAttemptsExceeded();
  }

  if (!verifyOtpCode(code, record.codeHash)) {
    await incrementOtpAttempts(record.id, record.attempts);
    return otpInvalid();
  }

  return { status: "ok", data: { otpId: record.id, maxAttempts: record.maxAttempts } };
}

/**
 * Marks a checked code used. Returns false when another request already used
 * it; callers treat that as success when their own action is confirmed.
 */
export async function consumeOtpCode(
  otpId: string,
  maxAttempts: number,
  now: Date = new Date(),
): Promise<boolean> {
  const consumed = await markOtpConsumed(otpId, maxAttempts, now.toISOString());

  return consumed.status === "ok" && consumed.data;
}

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

function otpInvalid() {
  return {
    status: "error" as const,
    error: serviceError("OTP_INVALID", "That code is not correct.", 401),
  };
}

function otpExpired() {
  return {
    status: "error" as const,
    error: serviceError("OTP_EXPIRED", "That code has expired. Request a new one.", 401),
  };
}

function otpAttemptsExceeded() {
  return {
    status: "error" as const,
    error: serviceError(
      "OTP_ATTEMPTS_EXCEEDED",
      "Too many wrong attempts. Request a new code.",
      429,
    ),
  };
}

function unavailableError() {
  return {
    status: "error" as const,
    error: serviceError(
      "BOOKING_UNAVAILABLE",
      "Booking is unavailable right now. Please try again later.",
      503,
    ),
  };
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
