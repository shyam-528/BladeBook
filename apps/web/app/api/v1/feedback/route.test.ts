import { beforeEach, describe, expect, it, vi } from "vitest";

const feedback = vi.hoisted(() => ({ submitFeedback: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkFeedbackAttemptLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/feedback", () => feedback);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { POST } from "./route";

const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";

function request(body: unknown): Request {
  return new Request("http://localhost/api/v1/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkFeedbackAttemptLimit.mockResolvedValue({ status: "ok", data: true });
  feedback.submitFeedback.mockResolvedValue({
    status: "ok",
    data: { thankYou: true, alreadySubmitted: false, googleReviewUrl: null },
  });
});

describe("POST /api/v1/feedback", () => {
  it("records a valid rating and returns the thank-you state", async () => {
    const response = await POST(request({ token: TOKEN, rating: 5, comment: " Great " }));
    const body = (await response.json()) as { data?: unknown };

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ thankYou: true, alreadySubmitted: false, googleReviewUrl: null });
    expect(feedback.submitFeedback).toHaveBeenCalledWith({
      token: TOKEN,
      rating: 5,
      comment: "Great",
    });
  });

  it("rejects an out-of-range rating before the service", async () => {
    const response = await POST(request({ token: TOKEN, rating: 9 }));

    expect(response.status).toBe(400);
    expect(feedback.submitFeedback).not.toHaveBeenCalled();
  });

  it("rejects a missing token", async () => {
    const response = await POST(request({ rating: 5 }));

    expect(response.status).toBe(400);
    expect(feedback.submitFeedback).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON", async () => {
    const response = await POST(
      new Request("http://localhost/api/v1/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("maps an invalid link to its 404 code", async () => {
    feedback.submitFeedback.mockResolvedValue({
      status: "error",
      error: {
        code: "FEEDBACK_LINK_INVALID",
        message: "This feedback link is invalid or has expired.",
        status: 404,
      },
    });

    const response = await POST(request({ token: TOKEN, rating: 5 }));
    const body = (await response.json()) as { error?: { code: string } };

    expect(response.status).toBe(404);
    expect(body.error?.code).toBe("FEEDBACK_LINK_INVALID");
  });

  it("passes the rate limit through before the service", async () => {
    rateLimit.checkFeedbackAttemptLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many attempts.", status: 429 },
    });

    const response = await POST(request({ token: TOKEN, rating: 5 }));

    expect(response.status).toBe(429);
    expect(feedback.submitFeedback).not.toHaveBeenCalled();
  });
});
