import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  bookingRetryEvent: vi.fn(),
  countRecentRateLimitEvents: vi.fn(),
  recordRateLimitEvent: vi.fn(),
  getSecuritySettings: vi.fn(),
}));

vi.mock("@/lib/data/rate-limit", () => data);

import {
  ADMIN_LOGIN_EMAIL_ACTION,
  ADMIN_LOGIN_IP_ACTION,
  checkAdminLoginLimit,
  checkBookingAttemptLimit,
  checkSessionAttemptLimit,
  clientIp,
  emailBucketKey,
} from "./rate-limit";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const WINDOW_START = "2026-12-23T09:45:00.000Z";
const EMAIL = "demo.owner@example.test";
const IP = "203.0.113.5";

function ok<T>(value: T) {
  return { status: "ok" as const, data: value };
}

beforeEach(() => {
  vi.clearAllMocks();
  data.countRecentRateLimitEvents.mockResolvedValue(ok(0));
  data.recordRateLimitEvent.mockResolvedValue(ok(true));
});

describe("booking attempts", () => {
  beforeEach(() => {
    data.getSecuritySettings.mockResolvedValue(ok({ bookingRateLimitPerHour: 10 }));
    data.bookingRetryEvent.mockResolvedValue("2026-12-23T09:02:03.123Z");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["127.0.0.1", "::1", "::ffff:127.0.0.1"])(
    "allows 1000 local development attempts for %s",
    async (ip) => {
      vi.stubEnv("NODE_ENV", "development");
      data.countRecentRateLimitEvents
        .mockResolvedValueOnce(ok(999))
        .mockResolvedValueOnce(ok(1000));
      expect(await checkBookingAttemptLimit(ip, NOW)).toEqual(ok(true));
      expect(await checkBookingAttemptLimit(ip, NOW)).toMatchObject({
        status: "error",
        error: { status: 429, code: "RATE_LIMITED", details: { retryAfterSeconds: 124 } },
      });
      expect(data.recordRateLimitEvent).toHaveBeenCalledTimes(1);
      expect(data.bookingRetryEvent).toHaveBeenCalledWith(
        "booking_attempt",
        ip,
        "2026-12-23T09:00:00.000Z",
        0,
      );
    },
  );

  it("keeps the configured limit for production, remote clients and sign-in", async () => {
    data.countRecentRateLimitEvents.mockResolvedValue(ok(10));
    vi.stubEnv("NODE_ENV", "production");
    expect(await checkBookingAttemptLimit("127.0.0.1", NOW)).toMatchObject({
      error: { status: 429 },
    });
    vi.stubEnv("NODE_ENV", "development");
    expect(await checkBookingAttemptLimit(IP, NOW)).toMatchObject({ error: { status: 429 } });
    expect(await checkSessionAttemptLimit("127.0.0.1", NOW)).toMatchObject({
      error: { status: 429 },
    });
    expect(data.recordRateLimitEvent).not.toHaveBeenCalled();
  });

  it("waits past the inclusive boundary when several events must expire", async () => {
    data.countRecentRateLimitEvents.mockResolvedValue(ok(12));
    data.bookingRetryEvent.mockResolvedValue("2026-12-23T09:00:00.000Z");
    expect(await checkBookingAttemptLimit(IP, NOW)).toMatchObject({
      error: { details: { retryAfterSeconds: 1 } },
    });
    expect(data.bookingRetryEvent).toHaveBeenCalledWith(
      "booking_attempt",
      IP,
      "2026-12-23T09:00:00.000Z",
      2,
    );
  });

  it("still rejects an attempt when the retry timestamp is unavailable", async () => {
    data.countRecentRateLimitEvents.mockResolvedValue(ok(10));
    data.bookingRetryEvent.mockResolvedValue(null);
    const result = await checkBookingAttemptLimit(IP, NOW);
    expect(result).toMatchObject({ error: { status: 429 } });
    expect(result).not.toHaveProperty("error.details");
    expect(data.recordRateLimitEvent).not.toHaveBeenCalled();
  });
});

describe("checkAdminLoginLimit", () => {
  it("allows an attempt below both limits and records one event per bucket", async () => {
    const result = await checkAdminLoginLimit(IP, EMAIL, NOW);

    expect(result).toEqual(ok(true));
    expect(data.countRecentRateLimitEvents).toHaveBeenNthCalledWith(
      1,
      ADMIN_LOGIN_IP_ACTION,
      IP,
      WINDOW_START,
    );
    expect(data.countRecentRateLimitEvents).toHaveBeenNthCalledWith(
      2,
      ADMIN_LOGIN_EMAIL_ACTION,
      emailBucketKey(EMAIL),
      WINDOW_START,
    );
    expect(data.recordRateLimitEvent).toHaveBeenCalledTimes(2);
    expect(data.recordRateLimitEvent).toHaveBeenNthCalledWith(1, ADMIN_LOGIN_IP_ACTION, IP);
    expect(data.recordRateLimitEvent).toHaveBeenNthCalledWith(
      2,
      ADMIN_LOGIN_EMAIL_ACTION,
      emailBucketKey(EMAIL),
    );
  });

  it("refuses at 10 attempts for one IP without touching the email bucket", async () => {
    data.countRecentRateLimitEvents.mockResolvedValue(ok(10));

    const result = await checkAdminLoginLimit(IP, EMAIL, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "RATE_LIMITED", status: 429 } });
    expect(data.countRecentRateLimitEvents).toHaveBeenCalledTimes(1);
    expect(data.countRecentRateLimitEvents).toHaveBeenCalledWith(
      ADMIN_LOGIN_IP_ACTION,
      IP,
      WINDOW_START,
    );
    expect(data.recordRateLimitEvent).not.toHaveBeenCalled();
  });

  it("refuses at 5 attempts for one email even from a fresh IP", async () => {
    data.countRecentRateLimitEvents.mockImplementation((action: string) =>
      Promise.resolve(ok(action === ADMIN_LOGIN_EMAIL_ACTION ? 5 : 0)),
    );

    const result = await checkAdminLoginLimit(IP, EMAIL, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "RATE_LIMITED" } });
    expect(data.recordRateLimitEvent).not.toHaveBeenCalled();
  });

  it("fails closed when the attempt count cannot be read", async () => {
    data.countRecentRateLimitEvents.mockResolvedValue({ status: "error" });

    const result = await checkAdminLoginLimit(IP, EMAIL, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "INTERNAL_ERROR" } });
    expect(data.recordRateLimitEvent).not.toHaveBeenCalled();
  });

  it("fails closed when the attempt cannot be recorded", async () => {
    data.recordRateLimitEvent.mockResolvedValue({ status: "error" });

    const result = await checkAdminLoginLimit(IP, EMAIL, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "INTERNAL_ERROR" } });
  });
});

describe("emailBucketKey", () => {
  it("is a stable sha256 digest that never contains the email", () => {
    const key = emailBucketKey(EMAIL);

    expect(key).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(key).not.toContain("@");
    expect(key).not.toContain("demo.owner");
    expect(emailBucketKey("  Demo.Owner@Example.Test ")).toBe(key);
    expect(emailBucketKey("someone.else@example.test")).not.toBe(key);
  });
});

describe("clientIp", () => {
  it("uses the first valid forwarded address, then x-real-ip, else null", () => {
    expect(
      clientIp({ headers: new Headers({ "x-forwarded-for": "garbage, 203.0.113.5, 10.0.0.1" }) }),
    ).toBe("203.0.113.5");
    expect(clientIp({ headers: new Headers({ "x-real-ip": "198.51.100.7" }) })).toBe(
      "198.51.100.7",
    );
    expect(clientIp({ headers: new Headers() })).toBeNull();
  });
});
