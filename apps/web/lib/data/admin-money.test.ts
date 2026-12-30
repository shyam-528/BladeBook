import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import {
  listExpenseRows,
  listPaymentHistory,
  loadCommissionRows,
  loadMoneyRows,
} from "./admin-money";
import { POSTGREST_PAGE_SIZE } from "./pagination";

const FROM_ISO = "2026-01-01T18:30:00.000Z";
const TO_ISO = "2027-01-01T18:30:00.000Z";

type ChainResult = { data?: unknown; error?: unknown };

type Builder = Record<string, ReturnType<typeof vi.fn>> & {
  then: (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

/**
 * A PostgREST builder whose `.range(offset, limit)` resolves the page stored
 * for that offset. Keying by offset (not call order) keeps concurrent queries
 * on the same table independent, like the real client.
 */
function pagedTable(pages: Record<number, ChainResult>): Builder {
  let current: ChainResult = { data: [], error: null };

  const builder: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(current).then(resolve, reject),
  };

  for (const method of ["select", "gte", "lt", "lte", "eq", "in", "order"]) {
    builder[method] = vi.fn(() => builder);
  }

  builder.range = vi.fn((offset: number) => {
    current = pages[offset] ?? { data: [], error: null };

    return builder;
  });

  return builder as Builder;
}

/** One fresh builder per `from()` call, all reading the same page map. */
function clientWith(tables: Record<string, () => Builder>) {
  return { from: vi.fn((name: string) => tables[name]?.() ?? pagedTable({})) };
}

function paymentRow(id: string) {
  return {
    id,
    appointment_id: null,
    customer_id: "c1",
    amount_paise: 1_000,
    currency: "INR",
    status: "captured",
    method: "cash",
    purpose: "full",
    provider: "razorpay",
    provider_payment_id: `pay_${id}`,
    provider_order_id: null,
    provider_status: "captured",
    captured_at: "2026-06-01T05:00:00+00:00",
    created_at: "2026-06-01T04:59:00+00:00",
  };
}

function appointmentRow(id: string) {
  return {
    id,
    staff_id: "s1",
    customer_id: "c1",
    status: "completed",
    starts_at: "2026-06-01T05:00:00+00:00",
    price_paise: 20_000,
  };
}

function commissionVisitRow(id: string) {
  return {
    id,
    staff_id: "s1",
    starts_at: "2026-06-01T05:00:00+00:00",
    appointment_services: [
      { service_id: "svc-1", service_name: "Haircut", price_paise: 20_000, quantity: 1 },
    ],
  };
}

function expenseRow(id: string) {
  return {
    id,
    category: "Supplies",
    amount_paise: 500,
    spent_at: "2026-06-01T05:00:00+00:00",
    note: null,
    created_at: "2026-06-01T05:01:00+00:00",
  };
}

/** A full PostgREST page, then a short tail, then the empty probe page. */
function pagesOfFullThen<T>(make: (index: number) => T, tail: number): Record<number, ChainResult> {
  const pages: Record<number, ChainResult> = {
    0: {
      data: Array.from({ length: POSTGREST_PAGE_SIZE }, (_, index) => make(index)),
      error: null,
    },
  };

  if (tail > 0) {
    pages[POSTGREST_PAGE_SIZE] = {
      data: Array.from({ length: tail }, (_, index) => make(POSTGREST_PAGE_SIZE + index)),
      error: null,
    };
  }

  return pages;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadMoneyRows", () => {
  function tables(paymentPages: Record<number, ChainResult> = {}) {
    return {
      payments: () => pagedTable(paymentPages),
      refunds: () => pagedTable({}),
      appointments: () => pagedTable(pagesOfFullThen((index) => appointmentRow(`a${index}`), 1)),
      staff: () =>
        pagedTable({ 0: { data: [{ id: "s1", display_name: "Barber A" }], error: null } }),
      customers: () =>
        pagedTable({ 0: { data: [{ id: "c1", full_name: "Kumar", mobile: "+919876543210" }] } }),
    };
  }

  it("reads every PostgREST page of payments and appointments instead of the first 1000", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith(tables(pagesOfFullThen((index) => paymentRow(`p${index}`), 1))),
    );

    const result = await loadMoneyRows(FROM_ISO, TO_ISO);

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.payments).toHaveLength(POSTGREST_PAGE_SIZE + 1);
    expect(result.data.appointments).toHaveLength(POSTGREST_PAGE_SIZE + 1);
  });

  it("fails instead of returning a partial total when a later page errors", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith(
        tables({
          0: {
            data: Array.from({ length: POSTGREST_PAGE_SIZE }, (_, index) =>
              paymentRow(`p${index}`),
            ),
            error: null,
          },
          [POSTGREST_PAGE_SIZE]: { data: null, error: { message: "boom" } },
        }),
      ),
    );

    await expect(loadMoneyRows(FROM_ISO, TO_ISO)).resolves.toEqual({ status: "error" });
  });
});

describe("listExpenseRows", () => {
  it("reads past one page (and past the old 200-row cap)", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith({
        expenses: () => pagedTable(pagesOfFullThen((index) => expenseRow(`e${index}`), 5)),
      }),
    );

    const result = await listExpenseRows(FROM_ISO, TO_ISO);

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data : []).toHaveLength(POSTGREST_PAGE_SIZE + 5);
  });

  it("fails when a page errors", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith({
        expenses: () =>
          pagedTable({
            0: {
              data: Array.from({ length: POSTGREST_PAGE_SIZE }, (_, index) =>
                expenseRow(`e${index}`),
              ),
              error: null,
            },
            [POSTGREST_PAGE_SIZE]: { data: null, error: { message: "boom" } },
          }),
      }),
    );

    await expect(listExpenseRows(FROM_ISO, TO_ISO)).resolves.toEqual({ status: "error" });
  });
});

describe("loadCommissionRows", () => {
  it("reads every page of completed visits so commission is not understated", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith({
        commission_rules: () => pagedTable({}),
        appointments: () =>
          pagedTable(pagesOfFullThen((index) => commissionVisitRow(`a${index}`), 1)),
        staff: () =>
          pagedTable({ 0: { data: [{ id: "s1", display_name: "Barber A" }], error: null } }),
      }),
    );

    const result = await loadCommissionRows(FROM_ISO, TO_ISO);

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.lines : []).toHaveLength(POSTGREST_PAGE_SIZE + 1);
  });
});

it("pages through receipts with the cashier, customer and assigned barber", async () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({
    ...paymentRow(String(i)),
    provider: "desk",
    collector: { display_name: "Desk" },
    customer: { full_name: "Guest", mobile: "0000000000" },
    visit: { barber: { display_name: "Barber" } },
  }));
  const query = pagedTable({ 25: { data: rows, error: null } });
  auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith({ payments: () => query }));
  const result = await listPaymentHistory(2);
  expect(query.range).toHaveBeenCalledWith(25, 50);
  expect(result.status).toBe("ok");
  if (result.status !== "ok") return;
  expect(result.data.hasMore).toBe(true);
  expect(result.data.rows).toHaveLength(25);
  expect(result.data.rows[0]).toMatchObject({
    customerName: "Guest",
    barberName: "Barber",
    payment: { collectedBy: "Desk" },
  });
});
