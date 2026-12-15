import { beforeEach, describe, expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({
  getMyPreferences: vi.fn(),
  updateMyPreferences: vi.fn(),
}));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/me", () => me);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { GET, PATCH } from "./route";

const EMPTY_CONSENT = { granted: false, grantedAt: null, revokedAt: null, updatedAt: null };
const RESPONSE = {
  customer: { fullName: "Asha Rao", mobile: "+919876543210" },
  consents: { bookingMessages: EMPTY_CONSENT, marketingMessages: EMPTY_CONSENT },
};

function bearer(token = "v1.payload.signature"): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

function get(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/me/preferences", { headers });
}

function patch(body: unknown, headers: Record<string, string> = bearer()): Request {
  return new Request("http://localhost/api/v1/me/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

type Body = {
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
};

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
  me.getMyPreferences.mockResolvedValue({ status: "ok", data: RESPONSE });
  me.updateMyPreferences.mockResolvedValue({ status: "ok", data: RESPONSE });
});

describe("GET /api/v1/me/preferences", () => {
  it("returns the signed-in customer's consents", async () => {
    const response = await GET(get(bearer()));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(me.getMyPreferences).toHaveBeenCalledWith("v1.payload.signature");
  });

  it("answers 401 without a session token", async () => {
    const response = await GET(get());

    expect(response.status).toBe(401);
    expect(me.getMyPreferences).not.toHaveBeenCalled();
    expect(rateLimit.checkMeRequestLimit).not.toHaveBeenCalled();
  });

  it("maps a rate limit to 429", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await GET(get(bearer()))).status).toBe(429);
    expect(me.getMyPreferences).not.toHaveBeenCalled();
  });

  it("passes a session error through", async () => {
    me.getMyPreferences.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const response = await GET(get(bearer("expired")));

    expect(response.status).toBe(401);
  });
});

describe("PATCH /api/v1/me/preferences", () => {
  it("updates a consent and returns the refreshed preferences", async () => {
    const response = await PATCH(
      patch({ consents: { bookingMessages: true } }, bearer("session-token")),
    );
    const body = (await response.json()) as Body;

    expect(response.status).toBe(200);
    expect(body.data).toEqual(RESPONSE);
    expect(me.updateMyPreferences).toHaveBeenCalledWith("session-token", {
      consents: { bookingMessages: true },
    });
  });

  it("trims the name and drops client-only fields", async () => {
    await PATCH(patch({ fullName: " Asha Rao ", isAdmin: true }));

    expect(me.updateMyPreferences).toHaveBeenCalledWith("v1.payload.signature", {
      fullName: "Asha Rao",
    });
  });

  it("answers 401 before reading the body without a token", async () => {
    const request = new Request("http://localhost/api/v1/me/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    expect((await PATCH(request)).status).toBe(401);
    expect(me.updateMyPreferences).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and an empty change", async () => {
    const badJson = new Request("http://localhost/api/v1/me/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json", ...bearer() },
      body: "{not json",
    });

    const invalid = await PATCH(badJson);
    const empty = await PATCH(patch({}));
    const emptyBody = (await empty.json()) as Body;

    expect(invalid.status).toBe(400);
    expect(empty.status).toBe(400);
    expect(emptyBody.error?.details).toEqual({
      _root: "Choose a name or a message preference to update.",
    });
    expect(me.updateMyPreferences).not.toHaveBeenCalled();
    expect(rateLimit.checkMeRequestLimit).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean consent", async () => {
    const response = await PATCH(patch({ consents: { marketingMessages: "yes" } }));

    expect(response.status).toBe(400);
    expect(me.updateMyPreferences).not.toHaveBeenCalled();
  });

  it("maps a rate limit to 429", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await PATCH(patch({ fullName: "Asha" }))).status).toBe(429);
    expect(me.updateMyPreferences).not.toHaveBeenCalled();
  });

  it("maps a service error to its status with the standard shape", async () => {
    me.updateMyPreferences.mockResolvedValue({
      status: "error",
      error: { code: "INTERNAL_ERROR", message: "Something went wrong.", status: 500 },
    });

    const response = await PATCH(patch({ fullName: "Asha" }));
    const body = (await response.json()) as Body;

    expect(response.status).toBe(500);
    expect(body.error).toEqual({
      code: "INTERNAL_ERROR",
      message: "Something went wrong.",
    });
  });
});
