import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import { findBotSession, saveBotSession } from "./whatsapp-bot";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/outbox.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    upsert: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const HASH = "a".repeat(64);

const ROW = {
  phone_hash: HASH,
  customer_id: "c0000000-0000-4000-8000-000000000001",
  state: "book_slot",
  context: { serviceId: "service-1" },
  last_inbound_at: "2026-12-23T10:00:00.000Z",
  expires_at: "2026-12-23T10:30:00.000Z",
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("findBotSession", () => {
  it("maps a stored session", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: ROW, error: null })) });

    await expect(findBotSession(HASH)).resolves.toEqual({
      status: "ok",
      data: {
        phoneHash: HASH,
        customerId: ROW.customer_id,
        state: "book_slot",
        context: { serviceId: "service-1" },
        lastInboundAt: ROW.last_inbound_at,
        expiresAt: ROW.expires_at,
      },
    });
  });

  it("falls back to the menu for an unknown state and a non-object context", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({ data: { ...ROW, state: "bogus", context: [1, 2] }, error: null }),
      ),
    });

    const result = await findBotSession(HASH);

    expect(result.status === "ok" && result.data).toEqual(
      expect.objectContaining({ state: "menu", context: {} }),
    );
  });

  it("returns null when there is no conversation yet", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: null })) });

    await expect(findBotSession(HASH)).resolves.toEqual({ status: "ok", data: null });
  });

  it("fails on a query error or without a client", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { message: "boom" } })) });

    await expect(findBotSession(HASH)).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(findBotSession(HASH)).resolves.toEqual({ status: "error" });
  });
});

describe("saveBotSession", () => {
  it("upserts one row per phone hash", async () => {
    const query = thenableQuery({ data: null, error: null });
    useClient({ from: vi.fn(() => query) });

    await expect(
      saveBotSession({
        phoneHash: HASH,
        customerId: null,
        state: "menu",
        context: {},
        lastInboundAt: "2026-12-23T10:00:00.000Z",
        expiresAt: "2026-12-23T10:30:00.000Z",
      }),
    ).resolves.toEqual({ status: "ok", data: true });

    expect(query.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ phone_hash: HASH, state: "menu" }),
      { onConflict: "phone_hash" },
    );
  });

  it("reports a write error and a missing client", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { code: "XX000" } })) });

    await expect(
      saveBotSession({
        phoneHash: HASH,
        customerId: null,
        state: "menu",
        context: {},
        lastInboundAt: "2026-12-23T10:00:00.000Z",
        expiresAt: "2026-12-23T10:30:00.000Z",
      }),
    ).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(
      saveBotSession({
        phoneHash: HASH,
        customerId: null,
        state: "menu",
        context: {},
        lastInboundAt: "2026-12-23T10:00:00.000Z",
        expiresAt: "2026-12-23T10:30:00.000Z",
      }),
    ).resolves.toEqual({ status: "error" });
  });
});
