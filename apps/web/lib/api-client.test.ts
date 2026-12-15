import { afterEach, describe, expect, it, vi } from "vitest";

import { apiDelete, apiGet, apiPost, bearer, isUnauthorized } from "./api-client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiRequest", () => {
  it("unwraps the data envelope", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: { services: [] } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await apiGet<{ services: unknown[] }>("/api/v1/services");

    expect(result).toEqual({ ok: true, data: { services: [] } });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/services",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("returns the documented error envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            { error: { code: "SLOT_TAKEN", message: "Taken.", details: { alternatives: [] } } },
            409,
          ),
        ),
    );

    const result = await apiGet("/api/v1/holds");

    expect(result).toEqual({
      ok: false,
      status: 409,
      code: "SLOT_TAKEN",
      message: "Taken.",
      details: { alternatives: [] },
    });
  });

  it("reports an offline request as status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const result = await apiGet("/api/v1/services");

    expect(result).toEqual({ ok: false, status: 0, code: "NETWORK_ERROR", message: "" });
  });

  it("sends JSON bodies and bearer tokens", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: { id: "hold-1" } }));
    vi.stubGlobal("fetch", fetchMock);

    await apiPost("/api/v1/bookings", { holdId: "hold-1" }, { headers: bearer("token-123") });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Headers;

    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ holdId: "hold-1" }));
    expect(headers.get("authorization")).toBe("Bearer token-123");
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("supports DELETE with an authorization header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: { status: "expired" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await apiDelete("/api/v1/holds/hold-1", { headers: bearer("token-123") });

    expect(result.ok).toBe(true);
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: "DELETE" }));
  });

  it("treats a non-envelope body as an invalid response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ something: true })));

    const result = await apiGet("/api/v1/services");

    expect(result).toEqual({
      ok: false,
      status: 200,
      code: "INVALID_RESPONSE",
      message: "",
    });
  });
});

describe("isUnauthorized", () => {
  it("is true only for a 401", () => {
    expect(isUnauthorized({ ok: false, status: 401, code: "UNAUTHORIZED", message: "" })).toBe(
      true,
    );
    expect(isUnauthorized({ ok: false, status: 409, code: "SLOT_TAKEN", message: "" })).toBe(false);
  });
});
