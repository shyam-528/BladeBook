import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ getQueueDisplay: vi.fn() }));

vi.mock("@/lib/server/queue", () => queue);

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  queue.getQueueDisplay.mockResolvedValue({
    status: "ok",
    data: {
      open: true,
      updatedAt: "2026-12-14T10:00:00.000Z",
      nowServing: [{ ticket: "ABC123", staffName: "Barber A" }],
      nextTickets: ["DEF456"],
      estimatedWaitMinutes: 10,
    },
  });
});

describe("GET /api/v1/queue/display", () => {
  it("returns the public display payload with no-store", async () => {
    const response = await GET(new Request("http://localhost/api/v1/queue/display"));
    const body = (await response.json()) as { data: unknown };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body.data).toMatchObject({ open: true, nextTickets: ["DEF456"] });
    expect(queue.getQueueDisplay).toHaveBeenCalledWith(undefined, expect.any(Date));
  });

  it("passes an optional service reference", async () => {
    await GET(new Request("http://localhost/api/v1/queue/display?service=haircut"));

    expect(queue.getQueueDisplay).toHaveBeenCalledWith("haircut", expect.any(Date));
  });

  it("maps a service error", async () => {
    queue.getQueueDisplay.mockResolvedValue({
      status: "error",
      error: {
        code: "QUEUE_UNAVAILABLE",
        message: "Queue updates are paused.",
        status: 503,
      },
    });

    const response = await GET(new Request("http://localhost/api/v1/queue/display"));

    expect(response.status).toBe(503);
  });
});
