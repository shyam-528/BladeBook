import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import { insertWebhookEvent, updateWebhookEventStatus } from "./webhooks";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/payments.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    single: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const ROW = {
  id: "a0000000-0000-4000-8000-000000000001",
  provider: "razorpay",
  event_id: "evt_1",
  event_type: "payment.captured",
  payload: { event: "payment.captured" },
  signature_verified: true,
  status: "received",
  processed_at: null,
  error: null,
  received_at: "2026-12-15T10:00:00.000Z",
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("insertWebhookEvent", () => {
  it("maps a stored event", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: ROW, error: null })) });

    const result = await insertWebhookEvent({
      provider: "razorpay",
      eventId: "evt_1",
      eventType: "payment.captured",
      payload: { event: "payment.captured" },
      signatureVerified: true,
    });

    expect(result).toEqual({
      status: "ok",
      data: {
        inserted: true,
        event: {
          id: ROW.id,
          provider: "razorpay",
          eventId: "evt_1",
          eventType: "payment.captured",
          payload: { event: "payment.captured" },
          signatureVerified: true,
          status: "received",
          processedAt: null,
          error: null,
          receivedAt: ROW.received_at,
        },
      },
    });
  });

  it("returns the existing row for a duplicate delivery", async () => {
    const from = vi
      .fn()
      .mockReturnValueOnce(thenableQuery({ data: null, error: { code: "23505" } }))
      .mockReturnValueOnce(thenableQuery({ data: { ...ROW, status: "processed" }, error: null }));

    useClient({ from });

    const result = await insertWebhookEvent({
      provider: "razorpay",
      eventId: "evt_1",
      eventType: "payment.captured",
      payload: {},
      signatureVerified: true,
    });

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.inserted : null).toBe(false);
    expect(result.status === "ok" ? result.data.event.status : null).toBe("processed");
  });

  it("fails without a client", async () => {
    useClient(null);

    await expect(
      insertWebhookEvent({
        provider: "razorpay",
        eventId: "evt_1",
        eventType: null,
        payload: {},
        signatureVerified: true,
      }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("updateWebhookEventStatus", () => {
  it("updates one row", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: [{ id: ROW.id }], error: null })) });

    await expect(
      updateWebhookEventStatus(ROW.id, {
        status: "processed",
        processedAt: "2026-12-15T10:01:00.000Z",
      }),
    ).resolves.toEqual({ status: "ok", data: true });
  });

  it("reports an error when the update fails", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { code: "XX000" } })) });

    await expect(
      updateWebhookEventStatus(ROW.id, { status: "failed", error: "provider down" }),
    ).resolves.toEqual({ status: "error" });
  });
});
