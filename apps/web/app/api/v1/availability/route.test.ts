import { beforeEach, describe, expect, it, vi } from "vitest";

const availability = vi.hoisted(() => ({ getAvailability: vi.fn() }));

vi.mock("@/lib/server/availability", () => availability);

import { GET } from "./route";

const RESPONSE = {
  service: {
    id: "d0000000-0000-4000-8000-000000000021",
    slug: "haircut",
    name: "Haircut",
    pricePaise: 20000,
    durationMinutes: 30,
    bufferMinutes: 5,
  },
  from: "2026-12-14",
  to: "2026-12-14",
  timeZone: "Asia/Kolkata",
  barbers: [],
  anyBarber: [],
};

function request(query: string): Request {
  return new Request(`http://localhost/api/v1/availability${query}`);
}

type Body = {
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
};

beforeEach(() => {
  vi.clearAllMocks();
  availability.getAvailability.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("GET /api/v1/availability", () => {
  it("returns 200 with the availability payload", async () => {
    const response = await GET(request("?service=haircut&date=2026-12-14"));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(availability.getAvailability).toHaveBeenCalledWith({
      service: "haircut",
      from: "2026-12-14",
      to: "2026-12-14",
    });
  });

  it("passes a staff filter through", async () => {
    await GET(
      request(
        "?service=haircut&from=2026-12-14&to=2026-12-20&staff=d0000000-0000-4000-8000-000000000003",
      ),
    );

    expect(availability.getAvailability).toHaveBeenCalledWith({
      service: "haircut",
      from: "2026-12-14",
      to: "2026-12-20",
      staffId: "d0000000-0000-4000-8000-000000000003",
    });
  });

  it("rejects a missing service", async () => {
    const response = await GET(request("?date=2026-12-14"));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(400);
    expect(body.error?.code).toBe("VALIDATION_ERROR");
    expect(availability.getAvailability).not.toHaveBeenCalled();
  });

  it("rejects an impossible date and a range longer than 31 days", async () => {
    const impossible = await GET(request("?service=haircut&date=2026-02-30"));
    const tooLong = await GET(request("?service=haircut&from=2026-12-01&to=2027-01-05"));

    expect(impossible.status).toBe(400);
    expect(tooLong.status).toBe(400);
    expect(availability.getAvailability).not.toHaveBeenCalled();
  });

  it("rejects a malformed staff id", async () => {
    const response = await GET(request("?service=haircut&date=2026-12-14&staff=nope"));

    expect(response.status).toBe(400);
  });

  it("maps a service error to its HTTP status", async () => {
    availability.getAvailability.mockResolvedValue({
      status: "error",
      error: { code: "SERVICE_NOT_FOUND", message: "This service is not available.", status: 404 },
    });

    const response = await GET(request("?service=nope&date=2026-12-14"));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(404);
    expect(body.error?.code).toBe("SERVICE_NOT_FOUND");
  });
});
