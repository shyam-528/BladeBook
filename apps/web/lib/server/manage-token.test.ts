import { describe, expect, it } from "vitest";
import { createManageToken, hashManageToken, verifyManageToken } from "./manage-token";

const SHA256_HEX = /^[0-9a-f]{64}$/;

describe("manage tokens", () => {
  it("creates distinct, URL-safe tokens", () => {
    const first = createManageToken();
    const second = createManageToken();

    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(32);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("hashes deterministically into a 64-character hex digest", () => {
    const token = "test-manage-token";
    const hash = hashManageToken(token);

    expect(hash).toMatch(SHA256_HEX);
    expect(hashManageToken(token)).toBe(hash);
  });

  it("never stores the raw token", () => {
    const token = createManageToken();

    expect(hashManageToken(token)).not.toContain(token);
  });

  it("produces different hashes for different tokens", () => {
    expect(hashManageToken("token-a")).not.toBe(hashManageToken("token-b"));
  });

  it("verifies the matching token and rejects any other", () => {
    const token = createManageToken();
    const stored = hashManageToken(token);

    expect(verifyManageToken(token, stored)).toBe(true);
    expect(verifyManageToken(token, stored.toUpperCase())).toBe(true);
    expect(verifyManageToken(`${token}x`, stored)).toBe(false);
    expect(verifyManageToken(token, hashManageToken("other"))).toBe(false);
    expect(verifyManageToken(token, "not-a-hash")).toBe(false);
  });
});
