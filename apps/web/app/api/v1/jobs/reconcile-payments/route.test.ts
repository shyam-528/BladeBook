import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reconcileService = vi.hoisted(() => ({ runPaymentReconciliation: vi.fn() }));

vi.mock("@/lib/server/reconcile", () => reconcileService);

const rateLimit = vi.hoisted(() => ({
  checkJobRunnerLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const SECRET = "job-runner-secret-for-tests-1234567890";

const REPORT = {
  day: "2026-12-15",
  timeZone: "Asia/Kolkata",
  provider: "fake",
  generatedAt: "2026-12-16T02:00:00.000Z",
  counts: {},
  payments: [],
  refunds: [],
  totals: {},
  balanced: true,
};

function post(
  body?: string,
  headers: Record<string, string> = { authorization: `Bearer ${SECRET}` },
): Request {
  return new Request("http://localhost/api/v1/jobs/reconcile-payments", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JOB_RUNNER_SECRET", SECRET);

  rateLimit.clientIp.mockReturnValue("203.0.113.7");
  rateLimit.checkJobRunnerLimit.mockResolvedValue({ status: "ok", data: true });
  reconcileService.runPaymentReconciliation.mockResolvedValue({
    status: "ok",
    data: { report: REPORT, replayed: false, alert: "not_needed" },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/v1/jobs/reconcile-payments", () => {
  it("rejects a missing secret with 401 and runs nothing", async () => {
    const response = await POST(post(undefined, {}));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
    expect(rateLimit.checkJobRunnerLimit).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret with 401", async () => {
    const response = await POST(post(undefined, { authorization: "Bearer wrong-secret" }));

    expect(response.status).toBe(401);
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
  });

  it("rejects a wrong X-Job-Secret header with 401", async () => {
    const response = await POST(post(undefined, { "x-job-secret": "wrong-secret" }));

    expect(response.status).toBe(401);
  });

  it("fails closed with 503 when no secret is configured", async () => {
    vi.stubEnv("JOB_RUNNER_SECRET", "");

    const response = await POST(post());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "JOB_UNAVAILABLE" },
    });
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
  });

  it("runs the job with a Bearer secret and returns the report", async () => {
    const response = await POST(post(JSON.stringify({ day: "2026-12-15", refresh: true })));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: { report: REPORT, replayed: false, alert: "not_needed" },
    });
    expect(rateLimit.checkJobRunnerLimit).toHaveBeenCalledWith("203.0.113.7");
    expect(reconcileService.runPaymentReconciliation).toHaveBeenCalledWith({
      day: "2026-12-15",
      refresh: true,
      now: expect.any(Date),
    });
  });

  it("accepts the X-Job-Secret header and an empty body", async () => {
    const response = await POST(post(undefined, { "x-job-secret": SECRET }));

    expect(response.status).toBe(200);
    expect(reconcileService.runPaymentReconciliation).toHaveBeenCalledWith({
      now: expect.any(Date),
    });
  });

  it("rejects invalid JSON with 400", async () => {
    const response = await POST(post("{not json"));

    expect(response.status).toBe(400);
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
  });

  it("rejects an impossible day with 400", async () => {
    const response = await POST(post(JSON.stringify({ day: "2026-02-30" })));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR", details: { day: expect.any(String) } },
    });
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
  });

  it("returns 429 when the runner budget is exhausted", async () => {
    rateLimit.checkJobRunnerLimit.mockResolvedValue({
      status: "error",
      error: {
        code: "RATE_LIMITED",
        message: "Too many job runs. Please try again later.",
        status: 429,
      },
    });

    const response = await POST(post());

    expect(response.status).toBe(429);
    expect(reconcileService.runPaymentReconciliation).not.toHaveBeenCalled();
  });

  it("keeps the service's provider-failure status and safe details", async () => {
    reconcileService.runPaymentReconciliation.mockResolvedValue({
      status: "error",
      error: {
        code: "PAYMENT_UNAVAILABLE",
        message: "The payment provider could not be read; nothing was reconciled.",
        status: 503,
        details: { day: "2026-12-15", providerAvailable: false, reason: "network_error" },
      },
    });

    const response = await POST(post());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "PAYMENT_UNAVAILABLE",
        message: "The payment provider could not be read; nothing was reconciled.",
        details: { day: "2026-12-15", providerAvailable: false, reason: "network_error" },
      },
    });
  });
});
