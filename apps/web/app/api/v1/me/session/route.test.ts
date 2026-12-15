import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ createSession: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkSessionAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/session", () => session);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const RESPONSE = {
  token: "v1.payload.signature",
  expiresAt: "2026-12-15T11:00:00.000Z",
  customer: { fullName: "Asha Rao" },
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/me/session", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

type Body = { data?: unknown; error?: { code: string; details?: unknown } };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue("203.0.113.5");
  rateLimit.checkSessionAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  session.createSession.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("POST /api/v1/me/session", () => {
  it("returns 201 with the signed token and the customer's name", async () => {
    const response = await POST(post({ mobile: "98765 43210", otpCode: "123456" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(201);
    expect(body.data).toEqual(RESPONSE);
    expect(session.createSession).toHaveBeenCalledWith({
      mobile: "+919876543210",
      otpCode: "123456",
    });
  });

  it("rate limits the attempt before checking the code", async () => {
    await POST(post({ mobile: "9876543210", otpCode: "123456" }));

    expect(rateLimit.clientIp).toHaveBeenCalled();
    expect(rateLimit.checkSessionAttemptLimit).toHaveBeenCalledWith("203.0.113.5");
  });

  it("rejects invalid JSON and a malformed body before the service", async () => {
    const badJson = new Request("http://localhost/api/v1/me/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    expect((await POST(badJson)).status).toBe(400);
    expect((await POST(post({ mobile: "9876543210", otpCode: "12345" }))).status).toBe(400);
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it("returns field details for a validation failure", async () => {
    const response = await POST(post({ mobile: "nope", otpCode: "123456" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("VALIDATION_ERROR");
    expect(body.error?.details).toEqual({ mobile: "Enter a valid Indian mobile number." });
  });

  it("maps a rate limit to 429", async () => {
    rateLimit.checkSessionAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many sign-in attempts.", status: 429 },
    });

    const response = await POST(post({ mobile: "9876543210", otpCode: "123456" }));

    expect(response.status).toBe(429);
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it("maps a wrong code to 401 without issuing a token", async () => {
    session.createSession.mockResolvedValue({
      status: "error",
      error: { code: "OTP_INVALID", message: "That code is not correct.", status: 401 },
    });

    const response = await POST(post({ mobile: "9876543210", otpCode: "000000" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(401);
    expect(body.error?.code).toBe("OTP_INVALID");
    expect(body.data).toBeUndefined();
  });

  it("maps an unknown number to 404", async () => {
    session.createSession.mockResolvedValue({
      status: "error",
      error: {
        code: "CUSTOMER_NOT_FOUND",
        message: "We could not find any bookings for this number yet.",
        status: 404,
      },
    });

    expect((await POST(post({ mobile: "9876543210", otpCode: "123456" }))).status).toBe(404);
  });

  it("never echoes the code or the secret in the response", async () => {
    const response = await POST(post({ mobile: "9876543210", otpCode: "424242" }));
    const text = await response.text();

    expect(text).not.toContain("424242");
    expect(text).not.toContain("SESSION_SECRET");
  });
});
