import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({
  getQueueStatus: vi.fn(),
  joinQueue: vi.fn(),
}));
const rateLimit = vi.hoisted(() => ({
  checkQueueAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/queue", () => queue);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET, POST } from "./route";

const ENTRY_ID = "d0000000-0000-4000-8000-000000000050";
const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";

function post(body: unknown): Request {
  return new Request("http://localhost/api/v1/queue", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

type Body = { data?: unknown; error?: { code: string } };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkQueueAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  queue.getQueueStatus.mockResolvedValue({
    status: "ok",
    data: {
      open: true,
      waitingCount: 0,
      inServiceCount: 0,
      estimatedWaitMinutes: 5,
      nowServing: [],
      nextTickets: [],
      entry: null,
    },
  });
  queue.joinQueue.mockResolvedValue({
    status: "ok",
    data: {
      id: ENTRY_ID,
      ticket: "D00000",
      status: "waiting",
      position: 1,
      estimatedWaitMinutes: 0,
      youAreNext: false,
      joinedAt: "2026-12-14T10:00:00.000Z",
      serviceName: "Haircut",
      staffId: null,
      accessToken: "token",
    },
  });
});

describe("GET /api/v1/queue", () => {
  it("returns the public status", async () => {
    const response = await GET(new Request("http://localhost/api/v1/queue?service=haircut"));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ open: true, estimatedWaitMinutes: 5 });
    expect(queue.getQueueStatus).toHaveBeenCalledWith({ serviceRef: "haircut" }, expect.any(Date));
  });

  it("passes the bearer token when an entry is requested", async () => {
    await GET(
      new Request(`http://localhost/api/v1/queue?entry=${ENTRY_ID}`, {
        headers: { authorization: "Bearer secret" },
      }),
    );

    expect(queue.getQueueStatus).toHaveBeenCalledWith(
      { entryId: ENTRY_ID, accessToken: "secret" },
      expect.any(Date),
    );
  });

  it("rejects a malformed entry id", async () => {
    const response = await GET(new Request("http://localhost/api/v1/queue?entry=nope"));

    expect(response.status).toBe(400);
    expect(queue.getQueueStatus).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/queue", () => {
  it("returns 201 with the joined entry", async () => {
    const response = await POST(post({ service: SERVICE_ID, mobile: "9876543210" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ ticket: "D00000", position: 1 });
    expect(queue.joinQueue).toHaveBeenCalledWith(
      { service: SERVICE_ID, mobile: "+919876543210" },
      expect.any(Date),
    );
  });

  it("drops client-supplied price and duration", async () => {
    await POST(
      post({ service: SERVICE_ID, mobile: "9876543210", pricePaise: 1, durationMinutes: 1 }),
    );

    const arg = queue.joinQueue.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(arg).not.toHaveProperty("pricePaise");
    expect(arg).not.toHaveProperty("durationMinutes");
  });

  it("rejects an invalid mobile", async () => {
    const response = await POST(post({ service: SERVICE_ID, mobile: "123" }));

    expect(response.status).toBe(400);
    expect(queue.joinQueue).not.toHaveBeenCalled();
  });

  it("returns 429 when the queue bucket is exhausted", async () => {
    rateLimit.checkQueueAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many queue attempts.", status: 429 },
    });

    const response = await POST(post({ service: SERVICE_ID, mobile: "9876543210" }));

    expect(response.status).toBe(429);
    expect(queue.joinQueue).not.toHaveBeenCalled();
  });

  it("maps an existing active entry to 409", async () => {
    queue.joinQueue.mockResolvedValue({
      status: "error",
      error: {
        code: "QUEUE_ALREADY_JOINED",
        message: "Already in the queue.",
        status: 409,
      },
    });

    const response = await POST(post({ service: SERVICE_ID, mobile: "9876543210" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("QUEUE_ALREADY_JOINED");
  });
});
