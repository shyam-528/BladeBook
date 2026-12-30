import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  findCustomerById: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

import type { ServiceResult } from "./errors";
import { requireSession } from "./session";
import { createSessionToken } from "./session-token";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const MOBILE = "+919876543210";
const CUSTOMER = {
  id: "d0000000-0000-4000-8000-000000000001",
  fullName: "Asha Rao",
  mobile: MOBILE,
};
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
  data.findCustomerById.mockResolvedValue({ status: "ok", data: CUSTOMER });
});

afterEach(() => {
  vi.unstubAllEnvs();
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
