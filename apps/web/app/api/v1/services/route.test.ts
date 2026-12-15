import { beforeEach, describe, expect, it, vi } from "vitest";

const catalogue = vi.hoisted(() => ({
  CATALOGUE_CACHE_CONTROL: "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  getServiceCatalogue: vi.fn(),
}));
const nextServer = vi.hoisted(() => ({ connection: vi.fn() }));

vi.mock("@/lib/server/catalogue", () => catalogue);
vi.mock("next/server", () => nextServer);

import { GET } from "./route";

const RESPONSE = {
  services: [
    {
      id: "d0000000-0000-4000-8000-000000000021",
      slug: "skin-fade",
      name: "Skin fade",
      description: null,
      category: "Hair",
      pricePaise: 25000,
      durationMinutes: 30,
      bufferMinutes: 5,
    },
  ],
  timeZone: "Asia/Kolkata",
};

type Body = { data?: unknown; error?: { code: string; message: string } };

beforeEach(() => {
  vi.clearAllMocks();
  nextServer.connection.mockResolvedValue(undefined);
  catalogue.getServiceCatalogue.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("GET /api/v1/services", () => {
  it("returns the catalogue with a shared cache header", async () => {
    const response = await GET();
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(response.headers.get("cache-control")).toBe(catalogue.CATALOGUE_CACHE_CONTROL);
    // The handler opts out of build-time prerendering: the menu is read per request.
    expect(nextServer.connection).toHaveBeenCalledTimes(1);
  });

  it("maps a catalogue failure to 503 with the error shape", async () => {
    catalogue.getServiceCatalogue.mockResolvedValue({
      status: "error",
      error: {
        code: "BOOKING_UNAVAILABLE",
        message: "The service menu is unavailable right now.",
        status: 503,
      },
    });

    const response = await GET();
    const body = (await response.json()) as Body;

    expect(response.status).toBe(503);
    expect(body.error).toEqual({
      code: "BOOKING_UNAVAILABLE",
      message: "The service menu is unavailable right now.",
    });
    expect(response.headers.get("cache-control")).toBeNull();
  });
});
