import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import {
  deleteTimeOffRow,
  insertCoupon,
  insertService,
  insertTimeOff,
  listManageStaff,
  listManageWorkingHours,
  syncStaffServices,
  updateServiceRow,
  updateWorkingHoursActive,
} from "./admin-manage";

const SERVICE_ID = "11111111-1111-4111-8111-111111111111";

type Result = { data: unknown; error: unknown };

function thenable<T extends object>(chain: T, result: Result): T {
  return Object.assign(chain, {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  });
}

/** select().order()... awaited as a thenable. */
function readChain(result: Result) {
  const chain = {
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    single: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };

  chain.select.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);

  return thenable(chain, result);
}

/** insert().select().single(). */
function insertChain(result: Result) {
  const chain = {
    insert: vi.fn(),
    select: vi.fn(),
    single: vi.fn().mockResolvedValue(result),
  };

  chain.insert.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);

  return chain;
}

/** update().eq().select().maybeSingle(). */
function updateChain(result: Result) {
  const chain = {
    update: vi.fn(),
    eq: vi.fn(),
    select: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };

  chain.update.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);

  return chain;
}

/** delete().eq()/not().select().maybeSingle() or awaited as a thenable. */
function deleteChain(result: Result) {
  const chain = {
    delete: vi.fn(),
    eq: vi.fn(),
    not: vi.fn(),
    select: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };

  chain.delete.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.not.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);

  return thenable(chain, result);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reads through the staff session client", () => {
  it("maps a staff row's role join and skills", async () => {
    const chain = readChain({
      data: [
        {
          id: "staff-1",
          display_name: "Barber A",
          title: "Barber",
          bio: null,
          is_bookable: true,
          is_active: true,
          sort_order: 1,
          roles: { code: "barber" },
          staff_services: [{ service_id: SERVICE_ID }],
        },
      ],
      error: null,
    });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(listManageStaff()).resolves.toEqual({
      status: "ok",
      data: [
        {
          id: "staff-1",
          displayName: "Barber A",
          title: "Barber",
          bio: null,
          role: "barber",
          isBookable: true,
          isActive: true,
          sortOrder: 1,
          serviceIds: [SERVICE_ID],
        },
      ],
    });
  });

  it("normalises Postgres times to HH:MM", async () => {
    const chain = readChain({
      data: [
        {
          id: "hours-1",
          staff_id: null,
          weekday: 1,
          opens_at: "09:00:00",
          closes_at: "18:30:00",
          is_active: true,
        },
      ],
      error: null,
    });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    const result = await listManageWorkingHours();

    expect(result).toEqual({
      status: "ok",
      data: [
        {
          id: "hours-1",
          staffId: null,
          weekday: 1,
          opensAt: "09:00",
          closesAt: "18:30",
          isActive: true,
        },
      ],
    });
  });

  it("reports a missing client or a database error as a failed read", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue(null);
    await expect(listManageStaff()).resolves.toEqual({ status: "error" });

    const chain = readChain({ data: null, error: { message: "boom" } });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(listManageWorkingHours()).resolves.toEqual({ status: "error" });
  });
});

describe("writes", () => {
  it("maps a service input to database columns and returns the new id", async () => {
    const chain = insertChain({ data: { id: SERVICE_ID }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(
      insertService({
        name: "Haircut",
        slug: "haircut",
        description: null,
        category: "Hair",
        pricePaise: 20000,
        durationMinutes: 30,
        isPublished: true,
        isActive: true,
      }),
    ).resolves.toEqual({ status: "ok", data: { id: SERVICE_ID } });

    expect(chain.insert).toHaveBeenCalledWith({
      name: "Haircut",
      slug: "haircut",
      description: null,
      category: "Hair",
      price_paise: 20000,
      duration_minutes: 30,
      is_published: true,
      is_active: true,
    });
  });

  it("maps unique violations to duplicate and an empty update to not_found", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(insertChain({ data: null, error: { code: "23505" } })),
    });

    await expect(
      insertService({
        name: "Haircut",
        slug: "haircut",
        description: null,
        category: null,
        pricePaise: 20000,
        durationMinutes: 30,
        isPublished: false,
        isActive: true,
      }),
    ).resolves.toEqual({ status: "duplicate" });

    const update = updateChain({ data: null, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(update),
    });

    await expect(
      updateServiceRow(SERVICE_ID, {
        name: "Haircut",
        slug: "haircut",
        description: null,
        category: null,
        pricePaise: 20000,
        durationMinutes: 30,
        isPublished: true,
        isActive: true,
      }),
    ).resolves.toEqual({ status: "not_found" });
  });

  it("toggles a working-hours row through is_active", async () => {
    const chain = updateChain({ data: { id: "hours-1" }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(updateWorkingHoursActive("hours-1", false)).resolves.toEqual({
      status: "ok",
      data: true,
    });
    expect(chain.update).toHaveBeenCalledWith({ is_active: false });
    expect(chain.eq).toHaveBeenCalledWith("id", "hours-1");
  });

  it("inserts time off with the owner as creator and maps the row back", async () => {
    const chain = insertChain({
      data: {
        id: "time-off-1",
        staff_id: "staff-1",
        starts_at: "2026-12-21T04:30:00+00:00",
        ends_at: "2026-12-21T10:30:00+00:00",
        reason: "Lunch",
      },
      error: null,
    });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(
      insertTimeOff({
        staffId: "staff-1",
        startsAt: "2026-12-21T04:30:00.000Z",
        endsAt: "2026-12-21T10:30:00.000Z",
        reason: "Lunch",
        createdBy: "owner-1",
      }),
    ).resolves.toEqual({
      status: "ok",
      data: {
        id: "time-off-1",
        staffId: "staff-1",
        startsAt: "2026-12-21T04:30:00+00:00",
        endsAt: "2026-12-21T10:30:00+00:00",
        reason: "Lunch",
      },
    });
    expect(chain.insert).toHaveBeenCalledWith({
      staff_id: "staff-1",
      starts_at: "2026-12-21T04:30:00.000Z",
      ends_at: "2026-12-21T10:30:00.000Z",
      reason: "Lunch",
      created_by: "owner-1",
    });
  });

  it("reports a delete of a missing row as not_found", async () => {
    const chain = deleteChain({ data: null, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await expect(deleteTimeOffRow("time-off-1")).resolves.toEqual({ status: "not_found" });
  });

  it("upserts new skills before deleting removed ones", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const remove = deleteChain({ data: null, error: null });
    const from = vi
      .fn()
      .mockReturnValueOnce({ upsert })
      .mockReturnValueOnce(remove);
    auth.createSupabaseAuthServerClient.mockResolvedValue({ from });

    await expect(syncStaffServices("staff-1", [SERVICE_ID])).resolves.toEqual({
      status: "ok",
      data: true,
    });

    expect(upsert).toHaveBeenCalledWith([{ staff_id: "staff-1", service_id: SERVICE_ID }], {
      onConflict: "staff_id,service_id",
      ignoreDuplicates: true,
    });
    expect(remove.not).toHaveBeenCalledWith("service_id", "in", `(${SERVICE_ID})`);
    expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(
      remove.not.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it("maps a coupon input to columns", async () => {
    const chain = insertChain({ data: { id: "coupon-1" }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(chain),
    });

    await insertCoupon({
      code: "NEWYEAR",
      description: null,
      discountType: "percent",
      discountValue: 10,
      maxDiscountPaise: 10000,
      minOrderPaise: 50000,
      validFrom: null,
      validUntil: null,
      maxRedemptions: 50,
      isActive: true,
    });

    expect(chain.insert).toHaveBeenCalledWith({
      code: "NEWYEAR",
      description: null,
      discount_type: "percent",
      discount_value: 10,
      max_discount_paise: 10000,
      min_order_paise: 50000,
      valid_from: null,
      valid_until: null,
      max_redemptions: 50,
      is_active: true,
    });
  });
});
