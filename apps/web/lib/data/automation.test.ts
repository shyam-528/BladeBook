import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import { cancelPendingMessages } from "./automation";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in serving queued results in order. */
function thenableQuery(results: QueryResult[]) {
  const queue = [...results];
  const next = (): QueryResult => queue.shift() ?? { data: null, error: null };

  const builder = {
    select: vi.fn(() => builder),
    update: vi.fn(() => builder),
    in: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("cancelPendingMessages", () => {
  it("cancels clean rows in one bulk update and scrubs token-bearing rows individually", async () => {
    const query = thenableQuery([
      {
        data: [
          { id: "clean-1", payload: { staff_name: "Barber A" } },
          {
            id: "token-1",
            payload: {
              calendar_line: "Add to calendar: https://example.test/x?token=raw-secret",
              staff_name: "Barber A",
            },
          },
        ],
        error: null,
      },
      { data: [{ id: "clean-1" }], error: null },
      { data: [{ id: "token-1" }], error: null },
    ]);
    useClient({ from: vi.fn(() => query) });

    await expect(
      cancelPendingMessages({
        ids: ["clean-1", "token-1"],
        reason: "superseded_by_booking_change",
      }),
    ).resolves.toEqual({ status: "ok", data: 2 });

    const updates = query.update.mock.calls.map(
      (call) => (call as unknown[])[0] as Record<string, unknown>,
    );

    expect(updates).toEqual([
      { status: "cancelled", last_error: "superseded_by_booking_change" },
      {
        status: "cancelled",
        last_error: "superseded_by_booking_change",
        payload: { calendar_line: "", staff_name: "Barber A" },
      },
    ]);
    expect(JSON.stringify(updates)).not.toContain("raw-secret");
  });

  it("returns 0 for no ids without touching the database", async () => {
    useClient(null);

    await expect(cancelPendingMessages({ ids: [], reason: "x" })).resolves.toEqual({
      status: "ok",
      data: 0,
    });
  });
});
