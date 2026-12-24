import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  getSecuritySettings: vi.fn(),
  countRecentOtpRequests: vi.fn(),
  countRecentOtpRequestsByIp: vi.fn(),
  invalidateActiveOtps: vi.fn(),
  insertOtpCode: vi.fn(),
  findLatestActiveOtp: vi.fn(),
  markOtpConsumed: vi.fn(),
  incrementOtpAttempts: vi.fn(),
}));

vi.mock("@/lib/data/otp", () => data);

const notifier = vi.hoisted(() => ({ sendOtpMessage: vi.fn() }));

vi.mock("@/lib/integrations/notifier", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/notifier")>()),
  ...notifier,
}));

import type { ServiceResult } from "./errors";
import {
  checkOtpCode,
  consumeOtpCode,
  generateOtpCode,
  hashOtpCode,
  requestOtp,
  verifyOtpCode,
} from "./otp";

const NOW = new Date("2026-12-14T00:00:00.000Z");
const MOBILE = "+919876543210";
const OTP_ID = "otp-1";
const CODE_HASH = hashOtpCode("123456");

const SETTINGS = {
  otpTtlMinutes: 5,
  otpMaxAttempts: 5,
  otpRateLimitPerHour: 3,
  bookingRateLimitPerHour: 10,
};

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function otpRow(overrides: Record<string, unknown> = {}) {
  return {
    id: OTP_ID,
    mobile: MOBILE,
    codeHash: CODE_HASH,
    expiresAt: "2026-12-14T00:05:00.000Z",
    attempts: 0,
    maxAttempts: 5,
    consumedAt: null,
    createdAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  data.getSecuritySettings.mockResolvedValue({ status: "ok", data: SETTINGS });
  data.countRecentOtpRequests.mockResolvedValue({ status: "ok", data: 0 });
  data.countRecentOtpRequestsByIp.mockResolvedValue({ status: "ok", data: 0 });
  data.invalidateActiveOtps.mockResolvedValue({ status: "ok", data: 0 });
  data.insertOtpCode.mockResolvedValue({ status: "ok", data: OTP_ID });
  data.findLatestActiveOtp.mockResolvedValue({ status: "ok", data: null });
  data.markOtpConsumed.mockResolvedValue({ status: "ok", data: true });
  data.incrementOtpAttempts.mockResolvedValue({ status: "ok", data: true });
  notifier.sendOtpMessage.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OTP codes", () => {
  it("generates uniform 6-digit codes, leading zeros included", () => {
    const codes = Array.from({ length: 200 }, () => generateOtpCode());

    for (const code of codes) {
      expect(code).toMatch(/^\d{6}$/);
    }

    expect(new Set(codes).size).toBeGreaterThan(1);
  });

  it("stores a salted digest, never the code", () => {
    const hash = hashOtpCode("123456");

    expect(hash).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(hash).not.toContain("123456");
    expect(hashOtpCode("123456")).not.toBe(hash); // fresh salt each time
  });

  it("verifies the matching code and rejects anything else", () => {
    expect(verifyOtpCode("123456", CODE_HASH)).toBe(true);
    expect(verifyOtpCode("654321", CODE_HASH)).toBe(false);
    expect(verifyOtpCode("123456", "not-a-hash")).toBe(false);
    expect(verifyOtpCode("123456", "scrypt::")).toBe(false);
  });
});

describe("requestOtp", () => {
  it("stores only the hash, with the configured expiry and attempt limit", async () => {
    const result = ok(await requestOtp({ mobile: "9876543210", ip: null }, NOW));

    expect(result).toEqual({ sent: true, expiresAt: "2026-12-14T00:05:00.000Z" });
    expect(result.devCode).toBeUndefined();
    expect(data.insertOtpCode).toHaveBeenCalledWith({
      mobile: MOBILE,
      codeHash: expect.stringMatching(/^scrypt:/),
      purpose: "booking",
      expiresAt: "2026-12-14T00:05:00.000Z",
      maxAttempts: 5,
      ip: null,
    });
    expect(notifier.sendOtpMessage).toHaveBeenCalledTimes(1);
  });

  it("returns devCode in development only, and it matches the stored hash", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = ok(await requestOtp({ mobile: MOBILE, ip: null }, NOW));

    expect(result.devCode).toMatch(/^\d{6}$/);

    const stored = data.insertOtpCode.mock.calls[0]?.[0] as { codeHash: string };

    expect(verifyOtpCode(result.devCode ?? "", stored.codeHash)).toBe(true);
  });

  it.each(["booking", "session"] as const)(
    "fails before creating a %s code without a production sender",
    async (purpose) => {
      vi.stubEnv("NODE_ENV", "production");

      const result = await requestOtp({ mobile: MOBILE, ip: null, purpose }, NOW);

      expect(result).toMatchObject({
        status: "error",
        error: { status: 503, code: "BOOKING_UNAVAILABLE" },
      });
      expect(data.invalidateActiveOtps).not.toHaveBeenCalled();
      expect(data.insertOtpCode).not.toHaveBeenCalled();
      expect(notifier.sendOtpMessage).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toMatch(/\d{6}/);
    },
  );

  it("retires just the undelivered code and hides provider errors", async () => {
    notifier.sendOtpMessage.mockRejectedValueOnce(new Error("private details"));
    const result = await requestOtp({ mobile: MOBILE, ip: null }, NOW);
    expect(result).toMatchObject({ status: "error", error: { status: 503 } });
    expect(JSON.stringify(result)).not.toContain("private details");
    expect(data.markOtpConsumed).toHaveBeenCalledWith(
      OTP_ID,
      SETTINGS.otpMaxAttempts,
      NOW.toISOString(),
    );
  });

  it("rejects an invalid Indian mobile", async () => {
    const result = await requestOtp({ mobile: "12345", ip: null }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("VALIDATION_ERROR");
    expect(data.insertOtpCode).not.toHaveBeenCalled();
  });

  it("limits requests per mobile", async () => {
    data.countRecentOtpRequests.mockResolvedValue({ status: "ok", data: 3 });

    const result = await requestOtp({ mobile: MOBILE, ip: null }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("RATE_LIMITED");
    expect(result.status === "error" ? result.error.status : null).toBe(429);
    expect(data.insertOtpCode).not.toHaveBeenCalled();
  });

  it("limits requests per IP as well", async () => {
    data.countRecentOtpRequestsByIp.mockResolvedValue({ status: "ok", data: 3 });

    const result = await requestOtp({ mobile: MOBILE, ip: "203.0.113.7" }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("RATE_LIMITED");
    expect(data.countRecentOtpRequestsByIp).toHaveBeenCalledWith(
      "203.0.113.7",
      "2026-12-13T23:00:00.000Z",
    );
    expect(data.insertOtpCode).not.toHaveBeenCalled();
  });

  it("invalidates earlier unused codes before storing the new one", async () => {
    await requestOtp({ mobile: MOBILE, ip: null }, NOW);

    expect(data.invalidateActiveOtps).toHaveBeenCalledWith(MOBILE, "booking", NOW.toISOString());
  });

  it("reports booking as unavailable when settings cannot be read", async () => {
    data.getSecuritySettings.mockResolvedValue({ status: "error" });

    const result = await requestOtp({ mobile: MOBILE, ip: null }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_UNAVAILABLE");
  });
});

describe("checkOtpCode", () => {
  it("rejects when no code exists", async () => {
    const result = await checkOtpCode(MOBILE, "123456", NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("OTP_INVALID");
  });

  it("rejects an expired code", async () => {
    data.findLatestActiveOtp.mockResolvedValue({
      status: "ok",
      data: otpRow({ expiresAt: "2026-12-13T23:59:00.000Z" }),
    });

    const result = await checkOtpCode(MOBILE, "123456", NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("OTP_EXPIRED");
  });

  it("rejects a code with no attempts left", async () => {
    data.findLatestActiveOtp.mockResolvedValue({
      status: "ok",
      data: otpRow({ attempts: 5 }),
    });

    const result = await checkOtpCode(MOBILE, "123456", NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("OTP_ATTEMPTS_EXCEEDED");
  });

  it("counts a wrong attempt and rejects", async () => {
    data.findLatestActiveOtp.mockResolvedValue({ status: "ok", data: otpRow({ attempts: 2 }) });

    const result = await checkOtpCode(MOBILE, "000000", NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("OTP_INVALID");
    expect(data.incrementOtpAttempts).toHaveBeenCalledWith(OTP_ID, 2);
    expect(data.markOtpConsumed).not.toHaveBeenCalled();
  });

  it("accepts the right code without consuming it", async () => {
    data.findLatestActiveOtp.mockResolvedValue({ status: "ok", data: otpRow() });

    const result = await checkOtpCode(MOBILE, "123456", NOW);

    expect(ok(result)).toEqual({ otpId: OTP_ID, maxAttempts: 5 });
    expect(data.markOtpConsumed).not.toHaveBeenCalled();
  });
});

describe("consumeOtpCode", () => {
  it("reports whether this request won the single consumption", async () => {
    expect(await consumeOtpCode(OTP_ID, 5, NOW)).toBe(true);
    expect(data.markOtpConsumed).toHaveBeenCalledWith(OTP_ID, 5, NOW.toISOString());

    data.markOtpConsumed.mockResolvedValue({ status: "ok", data: false });

    expect(await consumeOtpCode(OTP_ID, 5, NOW)).toBe(false);
  });
});
