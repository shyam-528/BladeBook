import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import { listDeliveryEvents, recordProviderStatus } from "./delivery";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/outbox.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    lt: vi.fn(() => builder),
    not: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const ROW = {
  id: "event-1",
  outbox_id: "outbox-1",
  event_type: "failed",
  status: "failed",
  provider_message_id: null,
  error: "rate limited",
  occurred_at: "2026-12-17T10:00:00.000Z",
  payload: {
    dedupeKey: "a12_payment_receipt:appointment-1:payment-1",
    channel: "whatsapp",
    attempts: 2,
    notifierCode: "rate_limited",
    providerCode: "130429",
  },
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("listDeliveryEvents", () => {
  it("maps the owner-safe fields of each event", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: [ROW], error: null })) });

    await expect(listDeliveryEvents()).resolves.toEqual({
      status: "ok",
      data: [
        {
          id: "event-1",
          outboxId: "outbox-1",
          eventType: "failed",
          status: "failed",
          channel: "whatsapp",
          attempt: 2,
          providerMessageId: null,
          errorCode: "rate_limited",
          error: "rate limited",
          occurredAt: "2026-12-17T10:00:00.000Z",
        },
      ],
    });
  });

  it("filters by message and paging instant, newest first, capped at 100", async () => {
    const query = thenableQuery({ data: [], error: null });
    useClient({ from: vi.fn(() => query) });

    await listDeliveryEvents({ outboxId: "outbox-1", before: "T1", limit: 500 });

    expect(query.eq).toHaveBeenCalledWith("outbox_id", "outbox-1");
    expect(query.lt).toHaveBeenCalledWith("occurred_at", "T1");
    expect(query.order).toHaveBeenCalledWith("occurred_at", { ascending: false });
    expect(query.limit).toHaveBeenCalledWith(100);
  });

  it("does not filter when no filter is asked for and clamps a bad limit", async () => {
    const query = thenableQuery({ data: [], error: null });
    useClient({ from: vi.fn(() => query) });

    await listDeliveryEvents({ limit: 0 });

    expect(query.eq).not.toHaveBeenCalled();
    expect(query.lt).not.toHaveBeenCalled();
    expect(query.limit).toHaveBeenCalledWith(1);
  });

  it("tolerates a null payload and a missing provider code", async () => {
    useClient({
      from: vi.fn(() => thenableQuery({ data: [{ ...ROW, payload: null }], error: null })),
    });

    const result = await listDeliveryEvents();

    expect(result.status === "ok" && result.data[0]).toEqual(
      expect.objectContaining({ channel: null, attempt: null, errorCode: null }),
    );
  });

  it("fails on a query error or without a client", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { message: "boom" } })) });

    await expect(listDeliveryEvents()).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(listDeliveryEvents()).resolves.toEqual({ status: "error" });
  });
});

describe("recordProviderStatus", () => {
  const STATUS = {
    providerEventId: "wamid.OUT:delivered",
    providerMessageId: "wamid.OUT",
    status: "delivered",
    occurredAtIso: "2026-12-23T10:00:00.000Z",
    payload: { conversation: "service" },
  };

  it("appends a status to the outbox row that sent the message", async () => {
    const outboxQuery = thenableQuery({ data: { id: "outbox-1" }, error: null });
    const insertQuery = thenableQuery({ data: null, error: null });
    const from = vi.fn().mockReturnValueOnce(outboxQuery).mockReturnValueOnce(insertQuery);

    useClient({ from });

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({
      status: "ok",
      data: "recorded",
    });

    expect(outboxQuery.eq).toHaveBeenCalledWith("provider_message_id", "wamid.OUT");
    expect(insertQuery.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        outbox_id: "outbox-1",
        provider_event_id: "wamid.OUT:delivered",
        provider_message_id: "wamid.OUT",
        event_type: "status",
        status: "delivered",
        occurred_at: STATUS.occurredAtIso,
      }),
    );
  });

  it("falls back to an earlier delivery event for the outbox id", async () => {
    const outboxQuery = thenableQuery({ data: null, error: null });
    const earlierQuery = thenableQuery({ data: { outbox_id: "outbox-9" }, error: null });
    const insertQuery = thenableQuery({ data: null, error: null });
    const from = vi
      .fn()
      .mockReturnValueOnce(outboxQuery)
      .mockReturnValueOnce(earlierQuery)
      .mockReturnValueOnce(insertQuery);

    useClient({ from });

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({
      status: "ok",
      data: "recorded",
    });
    expect(insertQuery.insert).toHaveBeenCalledWith(
      expect.objectContaining({ outbox_id: "outbox-9" }),
    );
  });

  it("does not store a status for an unknown message id", async () => {
    const from = vi
      .fn()
      .mockReturnValueOnce(thenableQuery({ data: null, error: null }))
      .mockReturnValueOnce(thenableQuery({ data: null, error: null }));

    useClient({ from });

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({
      status: "ok",
      data: "unmatched",
    });
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("reports a repeated status as a duplicate", async () => {
    const from = vi
      .fn()
      .mockReturnValueOnce(thenableQuery({ data: { id: "outbox-1" }, error: null }))
      .mockReturnValueOnce(thenableQuery({ data: null, error: { code: "23505" } }));

    useClient({ from });

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({
      status: "ok",
      data: "duplicate",
    });
  });

  it("fails on a read or write error and without a client", async () => {
    useClient({
      from: vi.fn(() => thenableQuery({ data: null, error: { code: "XX000" } })),
    });

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(recordProviderStatus(STATUS)).resolves.toEqual({ status: "error" });
  });
});
