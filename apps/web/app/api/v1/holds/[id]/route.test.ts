import { beforeEach, describe, expect, it, vi } from "vitest";

const holds = vi.hoisted(() => ({ releaseHold: vi.fn() }));

vi.mock("@/lib/server/holds", () => holds);

import { DELETE } from "./route";

const ID = "d0000000-0000-4000-8000-000000000071";

type Body = { data?: unknown; error?: { code: string } };

function remove(headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost/api/v1/holds/${ID}`, { method: "DELETE", headers });
}

const CONTEXT = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  holds.releaseHold.mockResolvedValue({ status: "ok", data: { id: ID, status: "expired" } });
});

describe("DELETE /api/v1/holds/[id]", () => {
  it("releases the hold with a bearer token", async () => {
    const response = await DELETE(remove({ authorization: "Bearer secret-token" }), CONTEXT);
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ id: ID, status: "expired" });
    expect(holds.releaseHold).toHaveBeenCalledWith(ID, "secret-token");
  });

  it("accepts the X-Manage-Token header", async () => {
    await DELETE(remove({ "x-manage-token": "header-token" }), CONTEXT);

    expect(holds.releaseHold).toHaveBeenCalledWith(ID, "header-token");
  });

  it("answers 401 without a token", async () => {
    const response = await DELETE(remove(), CONTEXT);

    expect(response.status).toBe(401);
    expect(holds.releaseHold).not.toHaveBeenCalled();
  });

  it("answers 401 for a non-bearer authorization header", async () => {
    const response = await DELETE(remove({ authorization: "Basic abc" }), CONTEXT);

    expect(response.status).toBe(401);
  });

  it("maps an unknown or mismatched hold to 404", async () => {
    holds.releaseHold.mockResolvedValue({
      status: "error",
      error: { code: "HOLD_NOT_FOUND", message: "This hold link is invalid.", status: 404 },
    });

    const response = await DELETE(remove({ authorization: "Bearer wrong" }), CONTEXT);
    const body = (await response.json()) as Body;

    expect(response.status).toBe(404);
    expect(body.error?.code).toBe("HOLD_NOT_FOUND");
  });
});
