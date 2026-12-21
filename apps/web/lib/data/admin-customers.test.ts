import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import {
  findCustomerDetailRow,
  findCustomerMobile,
  findCustomerNote,
  searchCustomerRows,
  updateCustomerNotes,
} from "./admin-customers";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const APPOINTMENT_ID = "33333333-3333-4333-8333-333333333333";
const NOW_ISO = "2026-12-21T05:00:00.000Z";

type ChainResult = { data?: unknown; error?: unknown; count?: number | null };

type Builder = Record<string, ReturnType<typeof vi.fn>> & {
  then: (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

/** A PostgREST builder: every method returns itself and awaiting resolves the result. */
function chain(result: ChainResult): Builder {
  const builder: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };

  for (const method of [
    "select",
    "or",
    "order",
    "range",
    "eq",
    "in",
    "gte",
    "limit",
    "maybeSingle",
    "update",
  ]) {
    builder[method] = vi.fn(() => builder);
  }

  return builder as Builder;
}

/** One client whose from(table) hands out the given chains in call order. */
function clientWith(chains: Builder[]) {
  const from = vi.fn();

  for (const next of chains) {
    from.mockReturnValueOnce(next);
  }

  return { from };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("searchCustomerRows", () => {
  it("reads one page and batches the per-customer summary", async () => {
    const customers = chain({
      data: [{ id: CUSTOMER_ID, full_name: "Test Customer", mobile: "+919876543210" }],
      error: null,
      count: 1,
    });
    const appointments = chain({
      data: [
        { customer_id: CUSTOMER_ID, status: "confirmed", starts_at: "2026-12-22T05:00:00+00:00" },
        { customer_id: CUSTOMER_ID, status: "completed", starts_at: "2026-12-01T05:00:00+00:00" },
        { customer_id: CUSTOMER_ID, status: "completed", starts_at: "2026-12-10T05:00:00+00:00" },
        { customer_id: CUSTOMER_ID, status: "no_show", starts_at: "2026-11-01T05:00:00+00:00" },
      ],
      error: null,
    });
    const consents = chain({
      data: [
        { customer_id: CUSTOMER_ID, type: "booking_messages", granted: true },
        { customer_id: CUSTOMER_ID, type: "marketing_messages", granted: false },
      ],
      error: null,
    });
    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith([customers, appointments, consents]),
    );

    const result = await searchCustomerRows({
      filter: "full_name.ilike.%Test%",
      from: 0,
      to: 19,
      nowIso: NOW_ISO,
    });

    expect(customers.or).toHaveBeenCalledWith("full_name.ilike.%Test%");
    expect(customers.range).toHaveBeenCalledWith(0, 19);
    expect(result).toEqual({
      status: "ok",
      data: {
        total: 1,
        rows: [
          {
            id: CUSTOMER_ID,
            fullName: "Test Customer",
            mobile: "+919876543210",
            upcomingCount: 1,
            lastVisitAt: "2026-12-10T05:00:00.000Z",
            noShowCount: 1,
            consents: [
              { type: "booking_messages", granted: true },
              { type: "marketing_messages", granted: false },
            ],
          },
        ],
      },
    });
  });

  it("does not add a search filter for everyone and stops on an empty page", async () => {
    const customers = chain({ data: [], error: null, count: 0 });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([customers]));

    await expect(
      searchCustomerRows({ filter: null, from: 0, to: 19, nowIso: NOW_ISO }),
    ).resolves.toEqual({ status: "ok", data: { rows: [], total: 0 } });

    expect(customers.or).not.toHaveBeenCalled();
  });

  it("reports a database or client error", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(
      searchCustomerRows({ filter: null, from: 0, to: 19, nowIso: NOW_ISO }),
    ).resolves.toEqual({ status: "error" });

    const customers = chain({ data: null, error: { message: "boom" }, count: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([customers]));

    await expect(
      searchCustomerRows({ filter: null, from: 0, to: 19, nowIso: NOW_ISO }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("findCustomerDetailRow", () => {
  it("assembles consent, no-shows, last visit and service snapshots", async () => {
    const customer = chain({
      data: {
        id: CUSTOMER_ID,
        full_name: "Test Customer",
        mobile: "+919876543210",
        notes: "Prefers a low fade",
        created_at: "2026-01-01T00:00:00+00:00",
      },
      error: null,
    });
    const upcoming = chain({
      data: [
        {
          id: APPOINTMENT_ID,
          status: "confirmed",
          starts_at: "2026-12-22T05:00:00+00:00",
          price_paise: 20000,
          staff_id: "staff-1",
        },
      ],
      error: null,
    });
    const history = chain({
      data: [
        {
          id: "a2",
          status: "completed",
          starts_at: "2026-12-10T05:00:00+00:00",
          price_paise: 12000,
          staff_id: "staff-1",
        },
      ],
      error: null,
    });
    const noShow = chain({ data: null, error: null, count: 2 });
    const lastVisit = chain({
      data: { starts_at: "2026-12-10T05:00:00+00:00" },
      error: null,
    });
    const visits = chain({ data: null, error: null, count: 7 });
    const consents = chain({
      data: [
        {
          type: "booking_messages",
          granted: true,
          granted_at: "2026-11-01T00:00:00+00:00",
          revoked_at: null,
        },
      ],
      error: null,
    });
    const services = chain({
      data: [
        { appointment_id: APPOINTMENT_ID, service_name: "Haircut", quantity: 2 },
        { appointment_id: "a2", service_name: "Beard trim", quantity: 1 },
      ],
      error: null,
    });
    const staff = chain({ data: [{ id: "staff-1", display_name: "Demo Barber A" }], error: null });

    auth.createSupabaseAuthServerClient.mockResolvedValue(
      clientWith([
        customer,
        upcoming,
        history,
        noShow,
        lastVisit,
        visits,
        consents,
        services,
        staff,
      ]),
    );

    const result = await findCustomerDetailRow(CUSTOMER_ID, NOW_ISO);

    expect(result.status).toBe("ok");

    if (result.status === "ok" && result.data !== null) {
      expect(result.data).toMatchObject({
        id: CUSTOMER_ID,
        fullName: "Test Customer",
        mobile: "+919876543210",
        notes: "Prefers a low fade",
        noShowCount: 2,
        lastVisitAt: "2026-12-10T05:00:00+00:00",
        totalVisits: 7,
        consents: [
          {
            type: "booking_messages",
            granted: true,
            grantedAt: "2026-11-01T00:00:00+00:00",
            revokedAt: null,
          },
        ],
      });
      expect(result.data.upcoming[0]).toMatchObject({
        id: APPOINTMENT_ID,
        staffName: "Demo Barber A",
        services: ["Haircut", "Haircut"],
      });
      expect(result.data.history[0]).toMatchObject({ id: "a2", services: ["Beard trim"] });
    }
  });

  it("returns null for a customer RLS hides and never queries appointments", async () => {
    const customer = chain({ data: null, error: null });
    const from = clientWith([customer]).from;
    auth.createSupabaseAuthServerClient.mockResolvedValue({ from });

    await expect(findCustomerDetailRow(CUSTOMER_ID, NOW_ISO)).resolves.toEqual({
      status: "ok",
      data: null,
    });
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("reports a failed read", async () => {
    const customer = chain({ data: null, error: { message: "boom" } });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([customer]));

    await expect(findCustomerDetailRow(CUSTOMER_ID, NOW_ISO)).resolves.toEqual({
      status: "error",
    });
  });
});

describe("mobile, note and update helpers", () => {
  it("reads the raw mobile for the audited reveal", async () => {
    const customer = chain({
      data: { full_name: "Test Customer", mobile: "+919876543210" },
      error: null,
    });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([customer]));

    await expect(findCustomerMobile(CUSTOMER_ID)).resolves.toEqual({
      status: "ok",
      data: { fullName: "Test Customer", mobile: "+919876543210" },
    });
  });

  it("reads the stored note", async () => {
    const customer = chain({ data: { notes: "Low fade" }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([customer]));

    await expect(findCustomerNote(CUSTOMER_ID)).resolves.toEqual({
      status: "ok",
      data: { notes: "Low fade" },
    });
  });

  it("writes the note and reports a row RLS did not update", async () => {
    const updated = chain({ data: [{ id: CUSTOMER_ID }], error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([updated]));

    await expect(updateCustomerNotes(CUSTOMER_ID, "Low fade")).resolves.toEqual({
      status: "ok",
      data: true,
    });
    expect(updated.update).toHaveBeenCalledWith({ notes: "Low fade" });
    expect(updated.eq).toHaveBeenCalledWith("id", CUSTOMER_ID);

    const hidden = chain({ data: [], error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue(clientWith([hidden]));

    await expect(updateCustomerNotes(CUSTOMER_ID, null)).resolves.toEqual({
      status: "ok",
      data: false,
    });
  });

  it("reports an unavailable client", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(findCustomerMobile(CUSTOMER_ID)).resolves.toEqual({ status: "error" });
    await expect(findCustomerNote(CUSTOMER_ID)).resolves.toEqual({ status: "error" });
    await expect(updateCustomerNotes(CUSTOMER_ID, "x")).resolves.toEqual({ status: "error" });
  });
});
