import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const adminMock = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));
const authMock = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => adminMock);
vi.mock("@/lib/supabase/auth-server", () => authMock);

import { loadSystemHealthForAdmin, loadSystemHealthForScan } from "./system-health";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/payments.test.ts. */
function thenableQuery(result: QueryResult) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(result).then(onFulfilled),
  };

  return builder;
}

const NOW = new Date("2026-12-17T12:00:00.000Z");

const OUTBOX_ROW = {
  id: "o-1",
  dedupe_key: "a25_weekly_report:none:2026-W51",
  last_error: "channel_unavailable",
  updated_at: "2026-12-17T10:00:00.000Z",
};

const WEBHOOK_ROW = {
  id: "w-1",
  provider: "razorpay",
  event_type: "payment.captured",
  error: "signature mismatch",
  received_at: "2026-12-17T10:05:00.000Z",
};

function client(input: { outbox: QueryResult; webhooks: QueryResult }) {
  const builders = {
    notification_outbox: thenableQuery(input.outbox),
    webhook_events: thenableQuery(input.webhooks),
  };

  return {
    from: vi.fn((table: keyof typeof builders) => builders[table]),
    builders,
  };
}

beforeEach(() => {
  adminMock.getSupabaseAdminClient.mockReset();
  authMock.createSupabaseAuthServerClient.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("loadSystemHealthForScan", () => {
  it("maps failed rows and reads the requested lookback", async () => {
    const fake = client({
      outbox: { data: [OUTBOX_ROW], error: null },
      webhooks: { data: [WEBHOOK_ROW], error: null },
    });

    adminMock.getSupabaseAdminClient.mockReturnValue(fake);

    await expect(loadSystemHealthForScan(NOW, 100, 24)).resolves.toEqual({
      status: "ok",
      data: {
        outbox: [
          {
            id: "o-1",
            dedupeKey: "a25_weekly_report:none:2026-W51",
            lastError: "channel_unavailable",
            failedAt: "2026-12-17T10:00:00.000Z",
          },
        ],
        webhooks: [
          {
            id: "w-1",
            provider: "razorpay",
            eventType: "payment.captured",
            error: "signature mismatch",
            receivedAt: "2026-12-17T10:05:00.000Z",
          },
        ],
      },
    });
    expect(fake.builders.notification_outbox.gte).toHaveBeenCalledWith(
      "updated_at",
      "2026-12-16T12:00:00.000Z",
    );
    expect(fake.builders.notification_outbox.eq).toHaveBeenCalledWith("status", "failed");
  });

  it("fails closed when a read fails or no client exists", async () => {
    adminMock.getSupabaseAdminClient.mockReturnValue(
      client({
        outbox: { data: null, error: { message: "boom" } },
        webhooks: { data: [], error: null },
      }),
    );

    await expect(loadSystemHealthForScan(NOW)).resolves.toEqual({ status: "error" });

    adminMock.getSupabaseAdminClient.mockReturnValue(null);

    await expect(loadSystemHealthForScan(NOW)).resolves.toEqual({ status: "error" });
  });
});

describe("loadSystemHealthForAdmin", () => {
  it("reads through the signed-in owner's client", async () => {
    const fake = client({
      outbox: { data: [], error: null },
      webhooks: { data: [WEBHOOK_ROW], error: null },
    });

    authMock.createSupabaseAuthServerClient.mockResolvedValue(fake);

    const health = await loadSystemHealthForAdmin(NOW);

    expect(health).toMatchObject({
      outbox: [],
      webhooks: [{ id: "w-1" }],
      backupChecks: "not_implemented",
      readAt: NOW.toISOString(),
    });
    expect(authMock.createSupabaseAuthServerClient).toHaveBeenCalledTimes(1);
    expect(adminMock.getSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it("returns null for a read failure or an unavailable session", async () => {
    authMock.createSupabaseAuthServerClient.mockResolvedValue(
      client({
        outbox: { data: null, error: { message: "boom" } },
        webhooks: { data: [], error: null },
      }),
    );

    await expect(loadSystemHealthForAdmin(NOW)).resolves.toBeNull();

    authMock.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(loadSystemHealthForAdmin(NOW)).resolves.toBeNull();
  });
});
