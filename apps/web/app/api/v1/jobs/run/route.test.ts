import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workerService = vi.hoisted(() => ({ runOutboxWorker: vi.fn() }));

vi.mock("@/lib/server/outbox-worker", () => workerService);

const rateLimit = vi.hoisted(() => ({
  checkOutboxRunnerLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const SECRET = "job-runner-secret-for-tests-1234567890";

const SUMMARY = {
  claimed: 2,
  sent: 1,
  skipped: 1,
  deferred: 0,
  retried: 0,
  failed: 0,
  recovered: 0,
};

function post(headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }): Request {
  return new Request("http://localhost/api/v1/jobs/run", { method: "POST", headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JOB_RUNNER_SECRET", SECRET);

  rateLimit.clientIp.mockReturnValue("203.0.113.7");
  rateLimit.checkOutboxRunnerLimit.mockResolvedValue({ status: "ok", data: true });
  workerService.runOutboxWorker.mockResolvedValue({ status: "ok", data: SUMMARY });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/v1/jobs/run", () => {
  it("rejects a missing secret with 401 and runs nothing", async () => {
    const response = await POST(post({}));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "UNAUTHORIZED" } });
    expect(workerService.runOutboxWorker).not.toHaveBeenCalled();
    expect(rateLimit.checkOutboxRunnerLimit).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret with 401", async () => {
    const response = await POST(post({ authorization: "Bearer wrong-secret" }));

    expect(response.status).toBe(401);
    expect(workerService.runOutboxWorker).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when no secret is configured", async () => {
    vi.stubEnv("JOB_RUNNER_SECRET", "");

    const response = await POST(post({}));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "JOB_UNAVAILABLE" } });
    expect(workerService.runOutboxWorker).not.toHaveBeenCalled();
  });

  it("accepts X-Job-Secret", async () => {
    const response = await POST(post({ "x-job-secret": SECRET }));

    expect(response.status).toBe(200);
  });

  it("runs the worker once and returns its summary", async () => {
    const response = await POST(post());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: SUMMARY });
    expect(rateLimit.checkOutboxRunnerLimit).toHaveBeenCalledWith("203.0.113.7");
    expect(workerService.runOutboxWorker).toHaveBeenCalledTimes(1);
    expect(workerService.runOutboxWorker).toHaveBeenCalledWith({ now: expect.any(Date) });
  });

  it("returns 429 when the runner budget is exhausted", async () => {
    rateLimit.checkOutboxRunnerLimit.mockResolvedValue({
      status: "error",
      error: {
        code: "RATE_LIMITED",
        message: "Too many worker runs. Please try again later.",
        status: 429,
      },
    });

    const response = await POST(post());

    expect(response.status).toBe(429);
    expect(workerService.runOutboxWorker).not.toHaveBeenCalled();
  });

  it("keeps the worker's failure status", async () => {
    workerService.runOutboxWorker.mockResolvedValue({
      status: "error",
      error: {
        code: "AUTOMATION_UNAVAILABLE",
        message: "The automation worker is unavailable right now.",
        status: 503,
      },
    });

    const response = await POST(post());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "AUTOMATION_UNAVAILABLE" },
    });
  });
});
