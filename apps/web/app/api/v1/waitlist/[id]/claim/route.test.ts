import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ claimWaitlist: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkManageAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/queue", () => queue);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const WAITLIST_ID = "d0000000-0000-4000-8000-000000000060";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";

function request(body?: unknown, token?: string): Request {
  return new Request(`http://localhost/api/v1/waitlist/${WAITLIST_ID}/claim`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function params(id = WAITLIST_ID) {
  return { params: Promise.resolve({ id }) };
}

type Body = { data?: unknown; error?: { code: string } };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkManageAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  queue.claimWaitlist.mockResolvedValue({
    status: "ok",
    data: {
      waitlistId: WAITLIST_ID,
      status: "claimed",
      appointment: {
        id: HOLD_ID,
        status: "confirmed",
        startsAt: "2026-12-14T11:00:00.000Z",
        staffId: BARBER_ID,
        pricePaise: 20000,
        services: [{ serviceName: "Haircut", durationMinutes: 30 }],
      },
      manageToken: "manage-token",
    },
  });
});

describe("POST /api/v1/waitlist/[id]/claim", () => {
  it("claims with a bearer token", async () => {
    const response = await POST(request(undefined, "claim-token"), params());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ status: "claimed" });
    expect(queue.claimWaitlist).toHaveBeenCalledWith(WAITLIST_ID, "claim-token", expect.any(Date));
  });

  it("accepts the token in the body as well", async () => {
    await POST(request({ claimToken: "body-token" }), params());

    expect(queue.claimWaitlist).toHaveBeenCalledWith(WAITLIST_ID, "body-token", expect.any(Date));
  });

  it("requires a token", async () => {
    const response = await POST(request(), params());

    expect(response.status).toBe(401);
    expect(queue.claimWaitlist).not.toHaveBeenCalled();
  });

  it("rejects a malformed waitlist id", async () => {
    const response = await POST(request(undefined, "claim-token"), params("not-a-uuid"));

    expect(response.status).toBe(400);
    expect(queue.claimWaitlist).not.toHaveBeenCalled();
  });

  it("maps the second claim to 409", async () => {
    queue.claimWaitlist.mockResolvedValue({
      status: "error",
      error: {
        code: "WAITLIST_ALREADY_CLAIMED",
        message: "This offer has already been claimed.",
        status: 409,
      },
    });

    const response = await POST(request(undefined, "claim-token"), params());
    const body = (await response.json()) as Body;

    expect(response.status).toBe(409);
    expect(body.error?.code).toBe("WAITLIST_ALREADY_CLAIMED");
  });

  it("returns 429 when the manage bucket is exhausted", async () => {
    rateLimit.checkManageAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many booking changes.", status: 429 },
    });

    const response = await POST(request(undefined, "claim-token"), params());

    expect(response.status).toBe(429);
  });
});
