import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  findPaymentById,
  findPaymentByIdempotencyKey,
  findPaymentByProviderReference,
  insertPayment,
  insertRefund,
  listPaymentsByAppointment,
  transitionPaymentStatus,
  updatePaymentProviderDetails,
} from "./payments";

type QueryResult = { data: unknown; error: unknown };

/**
 * A chainable PostgREST builder stand-in. `results` is one result or a queue:
 * each awaited terminal (then/maybeSingle/single) consumes the next one, so one
 * test can script the read and the write of the same function.
 */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    lt: vi.fn(() => builder),
    gt: vi.fn(() => builder),
    neq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    single: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const ROW = {
  id: "d0000000-0000-4000-8000-000000000081",
  appointment_id: "d0000000-0000-4000-8000-000000000071",
  customer_id: "d0000000-0000-4000-8000-000000000011",
  provider: "razorpay",
  provider_order_id: null,
  provider_link_id: "plink_1",
  provider_link_url: "https://rzp.io/i/abc",
  provider_status: "created",
  provider_payment_id: null,
  amount_paise: 10000,
  currency: "INR",
  status: "created",
  method: null,
  purpose: "deposit",
  idempotency_key: "booking:d0000000-0000-4000-8000-000000000071:deposit",
  notes: {},
  captured_at: null,
  failed_at: null,
  created_at: "2026-12-15T10:00:00.000Z",
  updated_at: "2026-12-15T10:00:00.000Z",
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("payment reads", () => {
  it("maps a payment row to camelCase and keeps paise as integers", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: ROW, error: null })) });

    const result = await findPaymentById(ROW.id);

    expect(result).toEqual({
      status: "ok",
      data: {
        id: ROW.id,
        appointmentId: ROW.appointment_id,
        customerId: ROW.customer_id,
        provider: "razorpay",
        providerOrderId: null,
        providerLinkId: "plink_1",
        providerLinkUrl: "https://rzp.io/i/abc",
        providerStatus: "created",
        providerPaymentId: null,
        amountPaise: 10000,
        currency: "INR",
        status: "created",
        method: null,
        purpose: "deposit",
        idempotencyKey: ROW.idempotency_key,
        notes: {},
        capturedAt: null,
        failedAt: null,
        createdAt: ROW.created_at,
        updatedAt: ROW.updated_at,
      },
    });
  });

  it("returns null for an unknown id and an error for a failed query", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: null })) });
    await expect(findPaymentById(ROW.id)).resolves.toEqual({ status: "ok", data: null });

    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { message: "denied" } })) });
    await expect(findPaymentById(ROW.id)).resolves.toEqual({ status: "error" });
  });

  it("filters by the idempotency key", async () => {
    const query = thenableQuery({ data: ROW, error: null });
    useClient({ from: vi.fn(() => query) });

    await findPaymentByIdempotencyKey(ROW.idempotency_key);

    expect(query.eq).toHaveBeenCalledWith("idempotency_key", ROW.idempotency_key);
  });

  it("finds a payment by a provider reference (webhook input)", async () => {
    const query = thenableQuery({ data: ROW, error: null });
    useClient({ from: vi.fn(() => query) });

    const result = await findPaymentByProviderReference({ providerLinkId: "plink_1" });

    expect(query.eq).toHaveBeenCalledWith("provider_link_id", "plink_1");
    expect(result.status === "ok" ? result.data?.providerLinkId : null).toBe("plink_1");
  });

  it("lists an appointment's payments newest first", async () => {    const query = thenableQuery({ data: [ROW], error: null });
    const from = vi.fn(() => query);
    useClient({ from });

    const result = await listPaymentsByAppointment(ROW.appointment_id);

    expect(from).toHaveBeenCalledWith("payments");
    expect(query.eq).toHaveBeenCalledWith("appointment_id", ROW.appointment_id);
    expect(query.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(result.status === "ok" ? result.data : []).toHaveLength(1);
  });

  it("reports failure when Supabase is not configured", async () => {
    useClient(null);
    await expect(findPaymentById(ROW.id)).resolves.toEqual({ status: "error" });
  });
});

describe("insertPayment", () => {
  it("writes the provider ids, paise amount and purpose, and reports the insert", async () => {
    const query = thenableQuery({ data: ROW, error: null });
    const from = vi.fn(() => query);
    useClient({ from });

    const result = await insertPayment({
      appointmentId: ROW.appointment_id,
      customerId: ROW.customer_id,
      provider: "razorpay",
      providerLinkId: "plink_1",
      providerLinkUrl: "https://rzp.io/i/abc",
      providerStatus: "created",
      amountPaise: 10000,
      currency: "INR",
      status: "created",
      purpose: "deposit",
      idempotencyKey: ROW.idempotency_key,
    });

    expect(query.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        appointment_id: ROW.appointment_id,
        provider_link_id: "plink_1",
        amount_paise: 10000,
        currency: "INR",
        status: "created",
        purpose: "deposit",
        idempotency_key: ROW.idempotency_key,
      }),
    );
    expect(result.status === "ok" ? result.data.inserted : null).toBe(true);
  });

  it("returns the existing row on a duplicate idempotency key instead of failing", async () => {
    const insertQuery = thenableQuery({
      data: null,
      error: { code: "23505", message: "duplicate key" },
    });
    const readQuery = thenableQuery({ data: ROW, error: null });
    const from = vi.fn().mockReturnValueOnce(insertQuery).mockReturnValueOnce(readQuery);
    useClient({ from });

    const result = await insertPayment({
      appointmentId: ROW.appointment_id,
      customerId: ROW.customer_id,
      provider: "razorpay",
      amountPaise: 10000,
      currency: "INR",
      status: "created",
      purpose: "deposit",
      idempotencyKey: ROW.idempotency_key,
    });

    expect(result.status === "ok" ? result.data.inserted : null).toBe(false);
    expect(result.status === "ok" ? result.data.payment.id : null).toBe(ROW.id);
  });
});

describe("transitionPaymentStatus", () => {
  it("applies a legal move with the status it read as an optimistic guard", async () => {
    const read = thenableQuery({ data: { status: "created" }, error: null });
    const write = thenableQuery({ data: [{ id: ROW.id }], error: null });
    const from = vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(write);
    useClient({ from });

    const result = await transitionPaymentStatus({
      id: ROW.id,
      to: "captured",
      nowIso: "2026-12-15T10:05:00.000Z",
      providerPaymentId: "pay_1",
    });

    expect(result).toEqual({ status: "ok", data: "ok" });
    expect(write.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "captured",
        captured_at: "2026-12-15T10:05:00.000Z",
        provider_payment_id: "pay_1",
      }),
    );
    expect(write.eq).toHaveBeenCalledWith("status", "created");
  });

  it("refuses an illegal move without writing (a late webhook cannot undo a refund)", async () => {
    const read = thenableQuery({ data: { status: "refunded" }, error: null });
    const from = vi.fn(() => read);
    useClient({ from });

    const result = await transitionPaymentStatus({
      id: ROW.id,
      to: "captured",
      nowIso: "2026-12-15T10:05:00.000Z",
    });

    expect(result).toEqual({ status: "ok", data: "invalid" });
    expect(read.update).not.toHaveBeenCalled();
  });

  it("reports a conflict when another writer moved the row first", async () => {
    const read = thenableQuery({ data: { status: "created" }, error: null });
    const write = thenableQuery({ data: [], error: null });
    const from = vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(write);
    useClient({ from });

    const result = await transitionPaymentStatus({
      id: ROW.id,
      to: "captured",
      nowIso: "2026-12-15T10:05:00.000Z",
    });

    expect(result).toEqual({ status: "ok", data: "conflict" });
  });

  it("treats the same status as an idempotent no-op", async () => {
    const read = thenableQuery({ data: { status: "captured" }, error: null });
    const from = vi.fn(() => read);
    useClient({ from });

    await expect(
      transitionPaymentStatus({
        id: ROW.id,
        to: "captured",
        nowIso: "2026-12-15T10:05:00.000Z",
      }),
    ).resolves.toEqual({ status: "ok", data: "ok" });
    expect(read.update).not.toHaveBeenCalled();
  });
});

describe("refunds and provider details", () => {
  it("inserts a refund and returns the existing one on a duplicate key", async () => {
    const REFUND = {
      id: "d0000000-0000-4000-8000-000000000091",
      payment_id: ROW.id,
      provider_refund_id: "rfnd_1",
      amount_paise: 10000,
      reason: "slot_taken",
      status: "processed",
      idempotency_key: `refund:${ROW.id}`,
      processed_at: "2026-12-15T10:06:00.000Z",
      created_at: "2026-12-15T10:06:00.000Z",
      updated_at: "2026-12-15T10:06:00.000Z",
    };
    const insertQuery = thenableQuery({ data: REFUND, error: null });
    useClient({ from: vi.fn(() => insertQuery) });

    const first = await insertRefund({
      paymentId: ROW.id,
      providerRefundId: "rfnd_1",
      amountPaise: 10000,
      reason: "slot_taken",
      status: "processed",
      idempotencyKey: `refund:${ROW.id}`,
      processedAt: "2026-12-15T10:06:00.000Z",
    });

    expect(first.status === "ok" ? first.data.inserted : null).toBe(true);
    expect(first.status === "ok" ? first.data.refund.amountPaise : null).toBe(10000);

    const duplicate = thenableQuery({
      data: null,
      error: { code: "23505", message: "duplicate key" },
    });
    const read = thenableQuery({ data: REFUND, error: null });
    const from = vi.fn().mockReturnValueOnce(duplicate).mockReturnValueOnce(read);
    useClient({ from });

    const second = await insertRefund({
      paymentId: ROW.id,
      amountPaise: 10000,
      status: "processed",
      idempotencyKey: `refund:${ROW.id}`,
    });

    expect(second.status === "ok" ? second.data.inserted : null).toBe(false);
    expect(second.status === "ok" ? second.data.refund.id : null).toBe(REFUND.id);
  });

  it("adopts a refund already stored under the provider's refund id", async () => {
    const EXISTING = {
      id: "d0000000-0000-4000-8000-000000000092",
      payment_id: ROW.id,
      provider_refund_id: "rfnd_2",
      amount_paise: 10000,
      reason: "provider_webhook",
      status: "processed",
      idempotency_key: "provider:rfnd_2",
      processed_at: "2026-12-15T10:06:00.000Z",
      created_at: "2026-12-15T10:06:00.000Z",
      updated_at: "2026-12-15T10:06:00.000Z",
    };
    const from = vi.fn()
      .mockReturnValueOnce(thenableQuery({ data: null, error: { code: "23505" } }))
      .mockReturnValueOnce(thenableQuery({ data: null, error: null }))
      .mockReturnValueOnce(thenableQuery({ data: EXISTING, error: null }));

    useClient({ from });

    const result = await insertRefund({
      paymentId: ROW.id,
      providerRefundId: "rfnd_2",
      amountPaise: 10000,
      status: "processed",
      idempotencyKey: `refund:${ROW.id}`,
    });

    expect(result.status === "ok" ? result.data.inserted : null).toBe(false);
    expect(result.status === "ok" ? result.data.refund.id : null).toBe(EXISTING.id);
  });

  it("updates provider details without touching the status", async () => {
    const query = thenableQuery({ data: null, error: null });
    useClient({ from: vi.fn(() => query) });

    await updatePaymentProviderDetails(ROW.id, { providerStatus: "paid" });

    expect(query.update).toHaveBeenCalledWith({ provider_status: "paid" });
    expect(query.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: expect.anything() }),
    );
  });
});
