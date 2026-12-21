import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  cancelPendingMessages,
  listConfirmedAppointmentsMissingConfirmation,
} from "./automation";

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

describe("listConfirmedAppointmentsMissingConfirmation", () => {
  it("calls the anti-join RPC with the reminder statuses and maps snake_case rows", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          id: "appt-1",
          customer_id: "cust-1",
          staff_id: "staff-1",
          status: "checked_in",
          starts_at: "2026-12-18T04:30:00.000Z",
          created_at: "2026-12-10T04:30:00.000Z",
        },
      ],
      error: null,
    });
    useClient({ rpc });

    await expect(
      listConfirmedAppointmentsMissingConfirmation({
        statuses: ["confirmed", "checked_in"],
        limit: 50,
      }),
    ).resolves.toEqual({
      status: "ok",
      data: [
        {
          id: "appt-1",
          customerId: "cust-1",
          staffId: "staff-1",
          status: "checked_in",
          startsAt: "2026-12-18T04:30:00.000Z",
          createdAt: "2026-12-10T04:30:00.000Z",
        },
      ],
    });

    expect(rpc).toHaveBeenCalledWith("list_confirmed_appointments_missing_a1", {
      p_statuses: ["confirmed", "checked_in"],
      p_limit: 50,
    });
  });

  it("fails on a database error and without a client", async () => {
    useClient({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "P0001" } }) });

    await expect(
      listConfirmedAppointmentsMissingConfirmation({ statuses: ["confirmed"], limit: 10 }),
    ).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(
      listConfirmedAppointmentsMissingConfirmation({ statuses: ["confirmed"], limit: 10 }),
    ).resolves.toEqual({ status: "error" });
  });
});
