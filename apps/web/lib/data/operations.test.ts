import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  listActiveProducts,
  listOpenReorderAlerts,
  openReorderAlert,
  readOperationSettingValues,
  resolveReorderAlert,
} from "./operations";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder; a queue lets paged reads end on an empty page. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: [], error: null });

  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    in: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    order: vi.fn(() => builder),
    range: vi.fn(() => builder),
    single: vi.fn(() => Promise.resolve(next())),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("readOperationSettingValues", () => {
  it("reads the requested keys into a map", async () => {
    const query = thenableQuery({
      data: [
        { key: "cash_up_time", value: "" },
        { key: "weekly_report_time", value: "09:00" },
      ],
      error: null,
    });

    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });

    const result = await readOperationSettingValues(["cash_up_time", "weekly_report_time"]);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.get("cash_up_time")).toBe("");
      expect(result.data.get("weekly_report_time")).toBe("09:00");
    }
  });

  it("fails closed on a read error", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => thenableQuery({ data: null, error: { message: "boom" } })),
    });

    await expect(readOperationSettingValues(["cash_up_time"])).resolves.toEqual({
      status: "error",
    });
  });
});

describe("listActiveProducts", () => {
  it("pages every active product and maps it", async () => {
    const query = thenableQuery([
      {
        data: [
          { id: "p-1", sku: "OIL", name: "Beard oil", stock_quantity: 2, reorder_level: 5 },
        ],
        error: null,
      },
      { data: [], error: null },
    ]);

    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });

    await expect(listActiveProducts()).resolves.toEqual({
      status: "ok",
      data: [{ id: "p-1", sku: "OIL", name: "Beard oil", stockQuantity: 2, reorderLevel: 5 }],
    });
  });
});

describe("openReorderAlert", () => {
  const ALERT_ROW = {
    id: "alert-1",
    product_id: "p-1",
    reorder_level: 5,
    stock_quantity: 2,
    opened_at: "2026-12-17T10:00:00.000Z",
    notified_at: null,
  };

  it("reads all open alerts even when the server returns short pages", async () => {
    const query = thenableQuery([
      { data: [ALERT_ROW], error: null },
      { data: [{ ...ALERT_ROW, id: "alert-2", product_id: "p-2" }], error: null },
      { data: [], error: null },
    ]);
    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });
    expect(await listOpenReorderAlerts()).toMatchObject({
      status: "ok",
      data: [{ id: "alert-1" }, { id: "alert-2" }],
    });
  });

  it("opens an alert", async () => {
    const query = thenableQuery({ data: ALERT_ROW, error: null });

    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });

    await expect(
      openReorderAlert({
        productId: "p-1",
        reorderLevel: 5,
        stockQuantity: 2,
        nowIso: "2026-12-17T10:00:00.000Z",
      }),
    ).resolves.toMatchObject({ status: "ok", data: { id: "alert-1", notifiedAt: null } });
  });

  it("returns the existing open alert on a unique violation (concurrent scan)", async () => {
    const query = thenableQuery([
      { data: null, error: { code: "23505" } },
      { data: ALERT_ROW, error: null },
    ]);

    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });

    await expect(
      openReorderAlert({
        productId: "p-1",
        reorderLevel: 5,
        stockQuantity: 2,
        nowIso: "2026-12-17T10:00:00.000Z",
      }),
    ).resolves.toMatchObject({ status: "ok", data: { id: "alert-1" } });
  });
});

describe("resolveReorderAlert", () => {
  it("closes the open row once", async () => {
    const query = thenableQuery({ data: [{ id: "alert-1" }], error: null });

    mocks.getSupabaseAdminClient.mockReturnValue({ from: vi.fn(() => query) });

    await expect(
      resolveReorderAlert({
        id: "alert-1",
        nowIso: "2026-12-18T10:00:00.000Z",
        reason: "restocked",
      }),
    ).resolves.toEqual({ status: "ok", data: true });
  });

  it("reports when the row was already resolved", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => thenableQuery({ data: [], error: null })),
    });

    await expect(
      resolveReorderAlert({ id: "alert-1", nowIso: "2026-12-18T10:00:00.000Z", reason: "restocked" }),
    ).resolves.toEqual({ status: "error" });
  });
});
