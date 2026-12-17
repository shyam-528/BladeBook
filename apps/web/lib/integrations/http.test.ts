import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout, parseJsonBody, redactSecret, truncate } from "./http";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("fetchWithTimeout", () => {
  it("returns the response and its raw text", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));

    const outcome = await fetchWithTimeout({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      url: "https://example.test/messages",
      init: { method: "POST" },
      timeoutMs: 1_000,
    });

    expect(outcome.status).toBe("response");
    if (outcome.status === "response") {
      expect(outcome.response.status).toBe(200);
      expect(outcome.text).toBe('{"ok":true}');
    }
  });

  it("aborts after the timeout and reports it", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    const pending = fetchWithTimeout({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      url: "https://example.test/messages",
      init: {},
      timeoutMs: 50,
    });
    await vi.advanceTimersByTimeAsync(50);

    await expect(pending).resolves.toEqual({ status: "timeout" });
  });

  it("reports a network error", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(
      fetchWithTimeout({
        fetchImpl: fetchImpl as unknown as typeof fetch,
        url: "https://example.test/messages",
        init: {},
        timeoutMs: 1_000,
      }),
    ).resolves.toEqual({ status: "network_error" });
  });
});

describe("body helpers", () => {
  it("parses JSON and tolerates empty or malformed text", () => {
    expect(parseJsonBody('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonBody("")).toBeNull();
    expect(parseJsonBody("<html>")).toBeNull();
  });

  it("redacts a secret and caps long text", () => {
    expect(redactSecret("bad token abc123 here", "abc123")).toBe("bad token [redacted] here");
    expect(redactSecret("nothing", "")).toBe("nothing");
    expect(truncate("x".repeat(400))).toHaveLength(300);
  });
});
