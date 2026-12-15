import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ joinWaitlist: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkQueueAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/queue", () => queue);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";
const WAITLIST_ID = "d0000000-0000-4000-8000-000000000060";

function post(body: unknown): Request {
  return new Request("http://localhost/api/v1/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

type Body = { data?: unknown; error?: { code: string } };

const VALID = {
  service: SERVICE_ID,
  mobile: "9876543210",
  desiredFrom: "2026-12-15T09:00:00.000Z",
  desiredTo: "2026-12-15T18:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkQueueAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  queue.joinWaitlist.mockResolvedValue({
    status: "ok",
    data: {
      id: WAITLIST_ID,
      status: "waiting",
      serviceName: "Haircut",
      staffId: null,
      desiredFrom: VALID.desiredFrom,
      desiredTo: VALID.desiredTo,
      claimToken: "claim-token",
    },
  });
});

describe("POST /api/v1/waitlist", () => {
  it("returns 201 with the claim token", async () => {
    const response = await POST(post(VALID));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ id: WAITLIST_ID, claimToken: "claim-token" });
    expect(queue.joinWaitlist).toHaveBeenCalledWith(
      {
        service: SERVICE_ID,
        mobile: "+919876543210",
        desiredFrom: VALID.desiredFrom,
        desiredTo: VALID.desiredTo,
      },
      expect.any(Date),
    );
  });

  it("requires an offset on both instants", async () => {
    const response = await POST(
      post({ ...VALID, desiredFrom: "2026-12-15T09:00:00", desiredTo: "2026-12-15T18:00:00" }),
    );

    expect(response.status).toBe(400);
    expect(queue.joinWaitlist).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON", async () => {
    const request = new Request("http://localhost/api/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
  });

  it("returns 429 when the queue bucket is exhausted", async () => {
    rateLimit.checkQueueAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many queue attempts.", status: 429 },
    });

    const response = await POST(post(VALID));

    expect(response.status).toBe(429);
    expect(queue.joinWaitlist).not.toHaveBeenCalled();
  });
});
