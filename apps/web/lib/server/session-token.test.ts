import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_TOKEN_AUDIENCE,
  SESSION_TOKEN_TTL_MINUTES,
  SESSION_TOKEN_VERSION,
  createSessionToken,
  verifySessionToken,
} from "./session-token";

const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000001";
const OTHER_CUSTOMER_ID = "d0000000-0000-4000-8000-000000000002";
const NOW = new Date("2026-12-15T10:00:00.000Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const SECRET = "test-session-secret-0123456789abcdef";

function decodePayload(token: string): Record<string, unknown> {
  const payloadPart = token.split(".")[1] ?? "";
  const json = Buffer.from(payloadPart, "base64url").toString("utf8");

  return JSON.parse(json) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("session tokens", () => {
  it("round-trips a signed token back to the customer id", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });

    expect(created).not.toBeNull();

    const verified = verifySessionToken(created?.token ?? "", NOW);

    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe(CUSTOMER_ID);
    expect(verified?.aud).toBe(SESSION_TOKEN_AUDIENCE);
    expect(verified?.iat).toBe(NOW_SECONDS);
    expect(verified?.exp).toBe(NOW_SECONDS + SESSION_TOKEN_TTL_MINUTES * 60);
    expect(verified?.jti.length).toBeGreaterThan(10);
  });

  it("starts with the version prefix and has exactly three parts", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });
    const parts = (created?.token ?? "").split(".");

    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe(SESSION_TOKEN_VERSION);
    expect(created?.token).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("signs an opaque payload: no mobile number, name or raw mobile claims", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });
    const claims = decodePayload(created?.token ?? "");

    expect(Object.keys(claims).sort()).toEqual(["aud", "exp", "iat", "jti", "sub"]);
    expect(created?.token).not.toContain("+91");
    expect(created?.token).not.toContain("9876543210");
    expect(claims).not.toHaveProperty("mobile");
    expect(claims).not.toHaveProperty("fullName");
  });

  it("derives expiresAt from the signed expiry", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });

    expect(created?.expiresAt).toBe(
      new Date((NOW_SECONDS + SESSION_TOKEN_TTL_MINUTES * 60) * 1000).toISOString(),
    );
  });

  it("honours a custom ttl", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW, ttlMinutes: 5 });

    expect(created?.payload.exp).toBe(NOW_SECONDS + 300);
  });

  it("produces a different token for the same customer each time", () => {
    const first = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });
    const second = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });

    expect(first?.token).not.toBe(second?.token);
    expect(first?.payload.jti).not.toBe(second?.payload.jti);
  });

  it("accepts the token just before expiry and rejects it at expiry", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW, ttlMinutes: 1 });

    expect(
      verifySessionToken(created?.token ?? "", new Date(NOW.getTime() + 59_000)),
    ).not.toBeNull();
    expect(verifySessionToken(created?.token ?? "", new Date(NOW.getTime() + 60_000))).toBeNull();
    expect(verifySessionToken(created?.token ?? "", new Date(NOW.getTime() + 61_000))).toBeNull();
  });

  it("rejects a payload edited to another customer", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });
    const [version, payloadPart, signature] = (created?.token ?? "").split(".");
    const claims = JSON.parse(
      Buffer.from(payloadPart ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...claims, sub: OTHER_CUSTOMER_ID }),
      "utf8",
    ).toString("base64url");

    expect(verifySessionToken(`${version}.${forgedPayload}.${signature}`, NOW)).toBeNull();
  });

  it("rejects a payload edited to extend the expiry", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW, ttlMinutes: 1 });
    const [version, payloadPart, signature] = (created?.token ?? "").split(".");
    const claims = JSON.parse(
      Buffer.from(payloadPart ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...claims, exp: NOW_SECONDS + 86_400 }),
      "utf8",
    ).toString("base64url");

    expect(
      verifySessionToken(
        `${version}.${forgedPayload}.${signature}`,
        new Date(NOW.getTime() + 120_000),
      ),
    ).toBeNull();
  });

  it("rejects a changed signature", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });
    const [version, payloadPart, signature] = (created?.token ?? "").split(".");
    const last = signature?.slice(-1) ?? "A";
    const tampered = `${signature?.slice(0, -1)}${last === "A" ? "B" : "A"}`;

    expect(verifySessionToken(`${version}.${payloadPart}.${tampered}`, NOW)).toBeNull();
  });

  it("rejects a token minted far in the future", () => {
    const future = new Date(NOW.getTime() + 10 * 60_000);
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: future });

    expect(verifySessionToken(created?.token ?? "", NOW)).toBeNull();
  });

  it("rejects malformed tokens without throwing", () => {
    const malformed = [
      "",
      "not-a-token",
      "v1",
      "v2.abc.def",
      "v1..signature",
      "v1.payload.",
      "v1.!!!.###",
      `v1.${"a".repeat(3000)}.signature`,
    ];

    for (const token of malformed) {
      expect(verifySessionToken(token, NOW)).toBeNull();
    }
  });

  it("refuses to create a token for a non-uuid customer", () => {
    expect(createSessionToken({ customerId: "not-a-uuid", now: NOW })).toBeNull();
  });

  it("treats a missing or short secret as not configured", () => {
    vi.stubEnv("SESSION_SECRET", "");

    expect(createSessionToken({ customerId: CUSTOMER_ID, now: NOW })).toBeNull();

    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });

    expect(created).toBeNull();

    vi.stubEnv("SESSION_SECRET", "too-short");

    expect(createSessionToken({ customerId: CUSTOMER_ID, now: NOW })).toBeNull();
  });

  it("cannot verify a token when the secret changes", () => {
    const created = createSessionToken({ customerId: CUSTOMER_ID, now: NOW });

    vi.stubEnv("SESSION_SECRET", "a-different-session-secret-0123456789");

    expect(verifySessionToken(created?.token ?? "", NOW)).toBeNull();
  });
});
