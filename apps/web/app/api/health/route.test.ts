import { describe, expect, it, vi } from "vitest";

// `connection()` needs the Next.js request store, which does not exist in a
// unit-test process. The route's payload logic is what we verify here.
vi.mock("next/server", () => ({
  connection: vi.fn().mockResolvedValue(undefined),
}));

import { GET } from "./route";

describe("GET /api/health", () => {
  it("returns 200 with the service name and an ISO timestamp", async () => {
    const response = await GET();

    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      status: string;
      service: string;
      timestamp: string;
    };

    expect(body.status).toBe("ok");
    expect(body.service).toBe("bladebook-web");
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
  });
});
