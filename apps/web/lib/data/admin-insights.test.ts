import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import { INSIGHTS_PAGE_SIZE, loadInsightsRows } from "./admin-insights";

const FROM_ISO = "2026-12-01T18:30:00.000Z";
const TO_ISO = "2026-12-31T18:30:00.000Z";

type ChainResult = { data?: unknown; error?: unknown };

type Builder = Record<string, ReturnType<typeof vi.fn>> & {
  then: (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

/** A fixed PostgREST builder: every method returns itself, awaiting gives the result. */
function table(result: ChainResult): Builder {
  const builder: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };

  for (const method of ["select", "gte", "lt", "lte", "eq", "order", "range", "maybeSingle", "or"]) {
    builder[method] = vi.fn(() => builder);
  }

  return builder as Builder;
}

/** A paged builder: each `.range()` call resolves the next page. */
function pagedTable(pages: ChainResult[]): Builder {
  const fallback: ChainResult = { data: [], error: null };
  let page = 0;
  let current = pages[0] ?? fallback;
  const builder: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(current).then(resolve, reject),
  };

  for (const method of ["select", "gte", "lt", "lte", "eq", "order", "maybeSingle", "or"]) {
    builder[method] = vi.fn(() => builder);
  }

  builder.range = vi.fn(() => {
    current = pages[page] ?? fallback;
    page += 1;

    return builder;
  });

  return builder as Builder;
}

function clientWith(tables: Record<string, Builder>) {
  return { from: vi.fn((name: string) => tables[name]) };
}

const PAYMENT_ROW = {
  amount_paise: 20_000,
  status: "captured",
  captured_at: "2026-12-22T05:00:00+00:00",
  created_at: "2026-12-22T04:59:00+00:00",
};

const REFUND_ROW = {
  amount_paise: 5_000,
  status: "processed",
  processed_at: "2026-12-22T06:00:00+00:00",
  created_at: "2026-12-22T05:59:00+00:00",
};

const APPOINTMENT_ROW = {
  id: "a1",
  staff_id: "s1",
  customer_id: "c1",
  status: "completed",
  starts_at: "2026-12-22T05:00:00+00:00",
  duration_minutes: 45,
  cancelled_at: null,
};

function happyTables() {
  return {
    payments: pagedTable([{ data: [PAYMENT_ROW], error: null }]),
    refunds: pagedTable([{ data: [REFUND_ROW], error: null }]),
    appointments: pagedTable([{ data: [APPOINTMENT_ROW], error: null }]),
    staff: table({ data: [{ id: "s1", display_name: "Barber A" }], error: null }),
    working_hours: table({
      data: [{ staff_id: null, weekday: 1, opens_at: "09:00:00", closes_at: "18:00:00" }],
      error: null,
    }),
    holidays: table({
      data: [{ holiday_date: "2026-12-25", is_closed: true, opens_at: null, closes_at: null }],
      error: null,
    }),
    settings: table({ data: { key: "free_cancel_hours", value: 2 }, error: null }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadInsightsRows", () => {
  it("reads the shop-day window and maps every row to camelCase", async () => {
    const tables = happyTables();

    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith(tables));

    await expect(loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31")).resolves.toEqual({
      status: "ok",
      data: {
        payments: [
          {
            amountPaise: 20_000,
            status: "captured",
            capturedAt: "2026-12-22T05:00:00+00:00",
            createdAt: "2026-12-22T04:59:00+00:00",
          },
        ],
        refunds: [
          {
            amountPaise: 5_000,
            status: "processed",
            processedAt: "2026-12-22T06:00:00+00:00",
            createdAt: "2026-12-22T05:59:00+00:00",
          },
        ],
        appointments: [
          {
            id: "a1",
            staffId: "s1",
            customerId: "c1",
            status: "completed",
            startsAt: "2026-12-22T05:00:00+00:00",
            durationMinutes: 45,
            cancelledAt: null,
          },
        ],
        staff: [{ id: "s1", displayName: "Barber A" }],
        workingHours: [{ staffId: null, weekday: 1, opensAt: "09:00:00", closesAt: "18:00:00" }],
        holidays: [{ date: "2026-12-25", isClosed: true, opensAt: null, closesAt: null }],
        freeCancelHours: 2,
      },
    });

    expect(tables.payments.or).toHaveBeenCalledWith(
      `and(captured_at.gte.${FROM_ISO},captured_at.lt.${TO_ISO}),and(captured_at.is.null,created_at.gte.${FROM_ISO},created_at.lt.${TO_ISO})`,
    );
    expect(tables.payments.range).toHaveBeenCalledWith(0, INSIGHTS_PAGE_SIZE - 1);
    expect(tables.refunds.or).toHaveBeenCalledWith(
      `and(processed_at.gte.${FROM_ISO},processed_at.lt.${TO_ISO}),and(processed_at.is.null,created_at.gte.${FROM_ISO},created_at.lt.${TO_ISO})`,
    );
    expect(tables.appointments.gte).toHaveBeenCalledWith("starts_at", FROM_ISO);
    expect(tables.appointments.lt).toHaveBeenCalledWith("starts_at", TO_ISO);
    expect(tables.staff.eq).toHaveBeenCalledWith("is_active", true);
    expect(tables.staff.eq).toHaveBeenCalledWith("is_bookable", true);
    expect(tables.holidays.gte).toHaveBeenCalledWith("holiday_date", "2026-12-01");
    expect(tables.holidays.lte).toHaveBeenCalledWith("holiday_date", "2026-12-31");
    expect(tables.settings.eq).toHaveBeenCalledWith("key", "free_cancel_hours");
  });

  it("pages through a result larger than the PostgREST row limit", async () => {
    const tables = happyTables();
    const firstPage = Array.from({ length: INSIGHTS_PAGE_SIZE }, (_, index) => ({
      ...APPOINTMENT_ROW,
      id: `a${index}`,
    }));

    tables.appointments = pagedTable([
      { data: firstPage, error: null },
      { data: [{ ...APPOINTMENT_ROW, id: "last" }], error: null },
    ]);
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith(tables));

    const result = await loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31");

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.appointments : []).toHaveLength(
      INSIGHTS_PAGE_SIZE + 1,
    );
    expect(tables.appointments.range).toHaveBeenNthCalledWith(1, 0, INSIGHTS_PAGE_SIZE - 1);
    expect(tables.appointments.range).toHaveBeenNthCalledWith(
      2,
      INSIGHTS_PAGE_SIZE,
      INSIGHTS_PAGE_SIZE * 2 - 1,
    );
  });

  it("fails instead of returning a partial page when a later page errors", async () => {
    const tables = happyTables();

    tables.appointments = pagedTable([
      { data: Array.from({ length: INSIGHTS_PAGE_SIZE }, () => APPOINTMENT_ROW), error: null },
      { data: null, error: { message: "boom" } },
    ]);
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith(tables));

    await expect(loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31")).resolves.toEqual({
      status: "error",
    });
  });

  it("falls back to the SPEC default when the cancellation setting is missing", async () => {
    const tables = happyTables();

    tables.settings = table({ data: null, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith(tables));

    const missing = await loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31");

    expect(missing.status === "ok" ? missing.data.freeCancelHours : -1).toBe(2);

    tables.settings = table({ data: { key: "free_cancel_hours", value: 1 }, error: null });

    const oneHour = await loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31");

    expect(oneHour.status === "ok" ? oneHour.data.freeCancelHours : -1).toBe(1);
  });

  it("fails when any query fails", async () => {
    const tables = happyTables();

    tables.staff = table({ data: null, error: { message: "boom" } });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith(tables));

    await expect(loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31")).resolves.toEqual({
      status: "error",
    });
  });

  it("fails without a client or when the client throws", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31")).resolves.toEqual({
      status: "error",
    });

    auth.createSupabaseAuthServerClient.mockRejectedValue(new Error("offline"));

    await expect(loadInsightsRows(FROM_ISO, TO_ISO, "2026-12-01", "2026-12-31")).resolves.toEqual({
      status: "error",
    });
  });
});
