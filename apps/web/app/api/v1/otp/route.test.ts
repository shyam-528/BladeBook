import { beforeEach, describe, expect, it, vi } from "vitest";

const otp = vi.hoisted(() => ({ requestOtp: vi.fn() }));
const rateLimit = vi.hoisted(() => ({ clientIp: vi.fn() }));

vi.mock("@/lib/server/otp", () => otp);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/v1/otp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

type Body = { data?: { devCode?: string }; error?: { code: string; details?: unknown } };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  otp.requestOtp.mockResolvedValue({
    status: "ok",
    data: { sent: true, expiresAt: "2026-12-14T00:05:00.000Z" },
  });
});

describe("POST /api/v1/otp", () => {
  it("returns 201 and normalises the mobile", async () => {
    const response = await POST(post({ mobile: "98765 43210" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(201);
    expect(body.data).toEqual({ sent: true, expiresAt: "2026-12-14T00:05:00.000Z" });
    expect(otp.requestOtp).toHaveBeenCalledWith({ mobile: "+919876543210", ip: null });
  });

  it("rejects an invalid mobile before the service call", async () => {
    const response = await POST(post({ mobile: "12345" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("VALIDATION_ERROR");
    expect(otp.requestOtp).not.toHaveBeenCalled();
  });

  it("passes an explicit session purpose through to the service", async () => {
    const response = await POST(post({ mobile: "9876543210", purpose: "session" }));

    expect(response.status).toBe(201);
    expect(otp.requestOtp).toHaveBeenCalledWith({
      mobile: "+919876543210",
      ip: null,
      purpose: "session",
    });
  });

  it("rejects an unknown purpose", async () => {
    const response = await POST(post({ mobile: "9876543210", purpose: "admin" }));

    expect(response.status).toBe(400);
    expect(otp.requestOtp).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON", async () => {
    const request = new Request("http://localhost/api/v1/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    expect((await POST(request)).status).toBe(400);
  });

  it("maps a rate limit to 429", async () => {
    otp.requestOtp.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many code requests.", status: 429 },
    });

    const response = await POST(post({ mobile: "9876543210" }));

    expect(response.status).toBe(429);
  });
});
