import { beforeEach, describe, expect, it, vi } from "vitest";

const catalogue = vi.hoisted(() => ({
  CATALOGUE_CACHE_CONTROL: "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  getStaffCatalogue: vi.fn(),
}));
const nextServer = vi.hoisted(() => ({ connection: vi.fn() }));

vi.mock("@/lib/server/catalogue", () => catalogue);
vi.mock("next/server", () => nextServer);

import { GET } from "./route";

const RESPONSE = {
  staff: [
    {
      id: "d0000000-0000-4000-8000-000000000003",
      displayName: "Bilal",
      title: "Senior barber",
      bio: null,
      photoUrl: null,
      serviceIds: ["d0000000-0000-4000-8000-000000000021"],
    },
  ],
};

type Body = { data?: unknown; error?: { code: string; message: string } };

beforeEach(() => {
  vi.clearAllMocks();
  nextServer.connection.mockResolvedValue(undefined);
  catalogue.getStaffCatalogue.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("GET /api/v1/staff", () => {
  it("returns the public staff list with a shared cache header", async () => {
    const response = await GET();
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(response.headers.get("cache-control")).toBe(catalogue.CATALOGUE_CACHE_CONTROL);
  });

  it("maps a directory failure to 503", async () => {
    catalogue.getStaffCatalogue.mockResolvedValue({
      status: "error",
      error: {
        code: "BOOKING_UNAVAILABLE",
        message: "The barber list is unavailable right now.",
        status: 503,
      },
    });

    const response = await GET();
    const body = (await response.json()) as Body;

    expect(response.status).toBe(503);
    expect(body.error?.code).toBe("BOOKING_UNAVAILABLE");
  });
});
