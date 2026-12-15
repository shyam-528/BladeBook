import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  findCustomerByMobile: vi.fn(),
  findCustomerById: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

const otp = vi.hoisted(() => ({
  checkOtpCode: vi.fn(),
  consumeOtpCode: vi.fn(),
}));

vi.mock("@/lib/server/otp", () => otp);

import type { ServiceResult } from "./errors";
import { createSession, requireSession } from "./session";
import { createSessionToken, verifySessionToken } from "./session-token";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const MOBILE = "+919876543210";
const CUSTOMER = {
  id: "d0000000-0000-4000-8000-000000000001",
  fullName: "Asha Rao",
  mobile: MOBILE,
};
const OTP = { otpId: "otp-session-1", maxAttempts: 5 };
const SECRET = "test-session-secret-0123456789abcdef";

function expectError<T>(result: ServiceResult<T>): {
  code: string;
  message: string;
  status: number;
} {
  if (result.status !== "error") {
    throw new Error("expected an error result");
  }

  return result.error;
}

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SESSION_SECRET", SECRET);
  otp.checkOtpCode.mockResolvedValue({ status: "ok", data: OTP });
  otp.consumeOtpCode.mockResolvedValue(true);
  data.findCustomerByMobile.mockResolvedValue({ status: "ok", data: CUSTOMER });
  data.findCustomerById.mockResolvedValue({ status: "ok", data: CUSTOMER });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("createSession", () => {
  it("rejects an invalid mobile before touching the OTP store", async () => {
    const error = expectError(await createSession({ mobile: "12345", otpCode: "123456" }, NOW));

    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.status).toBe(400);
    expect(otp.checkOtpCode).not.toHaveBeenCalled();
  });

  it("checks the session purpose, never the booking purpose", async () => {
    ok(await createSession({ mobile: "98765 43210", otpCode: "123456" }, NOW));

    expect(otp.checkOtpCode).toHaveBeenCalledWith(MOBILE, "123456", NOW, "session");
  });

  it("passes a wrong or expired code through unchanged", async () => {
    otp.checkOtpCode.mockResolvedValue({
      status: "error",
      error: { code: "OTP_INVALID", message: "That code is not correct.", status: 401 },
    });

    const error = expectError(await createSession({ mobile: MOBILE, otpCode: "000000" }, NOW));

    expect(error.code).toBe("OTP_INVALID");
    expect(data.findCustomerByMobile).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });

  it("issues a short-lived token signed for the customer id", async () => {
    const result = ok(await createSession({ mobile: MOBILE, otpCode: "123456" }, NOW));

    expect(result.customer).toEqual({ fullName: CUSTOMER.fullName });
    expect(result.expiresAt).toBe("2026-12-15T11:00:00.000Z");
    expect(result).not.toHaveProperty("mobile");
    expect(otp.consumeOtpCode).toHaveBeenCalledWith(OTP.otpId, OTP.maxAttempts, NOW);

    const payload = verifySessionToken(result.token, NOW);

    expect(payload?.sub).toBe(CUSTOMER.id);
    // The token is opaque: the response body (and the token) never carry the
    // mobile number.
    expect(result.token).not.toContain("9876543210");
  });

  it("does not create an account for a number with no bookings", async () => {
    data.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });

    const error = expectError(await createSession({ mobile: MOBILE, otpCode: "123456" }, NOW));

    expect(error.code).toBe("CUSTOMER_NOT_FOUND");
    expect(error.status).toBe(404);
    // The code stays usable until expiry; no session was created.
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });

  it("answers 503 instead of issuing an unsigned session", async () => {
    vi.stubEnv("SESSION_SECRET", "too-short");

    const error = expectError(await createSession({ mobile: MOBILE, otpCode: "123456" }, NOW));

    expect(error.code).toBe("SESSION_UNAVAILABLE");
    expect(error.status).toBe(503);
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });

  it("answers 500 when the customer lookup fails", async () => {
    data.findCustomerByMobile.mockResolvedValue({ status: "error" });

    const error = expectError(await createSession({ mobile: MOBILE, otpCode: "123456" }, NOW));

    expect(error.code).toBe("INTERNAL_ERROR");
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });
});

describe("requireSession", () => {
  it("resolves a valid token to the customer row", async () => {
    const created = createSessionToken({ customerId: CUSTOMER.id, now: NOW });
    const result = ok(await requireSession(created?.token ?? "", NOW));

    expect(result.customer).toEqual(CUSTOMER);
    expect(result.token.sub).toBe(CUSTOMER.id);
    expect(data.findCustomerById).toHaveBeenCalledWith(CUSTOMER.id);
  });

  it("rejects a malformed or expired token with 401", async () => {
    const created = createSessionToken({ customerId: CUSTOMER.id, now: NOW, ttlMinutes: 1 });

    for (const token of ["", "garbage", created?.token ?? ""]) {
      const at = token === created?.token ? new Date(NOW.getTime() + 120_000) : NOW;
      const error = expectError(await requireSession(token, at));

      expect(error.code).toBe("SESSION_INVALID");
      expect(error.status).toBe(401);
    }

    expect(data.findCustomerById).not.toHaveBeenCalled();
  });

  it("rejects a token signed with a different secret", async () => {
    const created = createSessionToken({ customerId: CUSTOMER.id, now: NOW });

    vi.stubEnv("SESSION_SECRET", "another-session-secret-0123456789abc");

    const error = expectError(await requireSession(created?.token ?? "", NOW));

    expect(error.code).toBe("SESSION_INVALID");
  });

  it("invalidates the token when the customer row is gone", async () => {
    const created = createSessionToken({ customerId: CUSTOMER.id, now: NOW });

    data.findCustomerById.mockResolvedValue({ status: "ok", data: null });

    const error = expectError(await requireSession(created?.token ?? "", NOW));

    expect(error.code).toBe("SESSION_INVALID");
  });

  it("answers 500 when the customer lookup fails", async () => {
    const created = createSessionToken({ customerId: CUSTOMER.id, now: NOW });

    data.findCustomerById.mockResolvedValue({ status: "error" });

    const error = expectError(await requireSession(created?.token ?? "", NOW));

    expect(error.code).toBe("INTERNAL_ERROR");
  });
});
