import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  claimOutboxBatch,
  deferOutboxRow,
  failStaleOutboxLease,
  findOutboxAppointment,
  findOutboxTemplate,
  insertOutboxDeliveryEvent,
  listMarketingSentAt,
  listStaleOutboxLeases,
  markOutboxRetry,
  markOutboxSendStarted,
  markOutboxSent,
  markOutboxSkipped,
  requeueStaleOutboxLease,
} from "./outbox-worker";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/payments.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    not: vi.fn(() => builder),
    lt: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(next())),
    single: vi.fn(() => Promise.resolve(next())),
    then: (onFulfilled: (value: QueryResult) => unknown) => Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const OUTBOX_ROW = {
  id: "outbox-1",
  dedupe_key: "a12_payment_receipt:appointment-1:payment-1",
  customer_id: "customer-1",
  appointment_id: "appointment-1",
  template_id: "template-1",
  channel: "whatsapp",
  recipient: "+919876543210",
  payload: { paymentId: "payment-1" },
  status: "processing",
  attempts: 1,
  max_attempts: 3,
  send_started_at: null,
  message_kind: "utility",
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("claimOutboxBatch", () => {
  it("calls the claim RPC with the worker, limit and clock, and maps rows", async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: [OUTBOX_ROW], error: null }));
    useClient({ rpc });

    await expect(
      claimOutboxBatch({ workerId: "worker-1", limit: 5, nowIso: "2026-12-16T10:00:00.000Z" }),
    ).resolves.toEqual({
      status: "ok",
      data: [
        {
          id: "outbox-1",
          dedupeKey: "a12_payment_receipt:appointment-1:payment-1",
          customerId: "customer-1",
          appointmentId: "appointment-1",
          templateId: "template-1",
          channel: "whatsapp",
          recipient: "+919876543210",
          payload: { paymentId: "payment-1" },
          attempts: 1,
          maxAttempts: 3,
          sendStartedAt: null,
          messageKind: "utility",
        },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("claim_notification_outbox", {
      p_worker_id: "worker-1",
      p_limit: 5,
      p_now: "2026-12-16T10:00:00.000Z",
    });
  });

  it("returns an empty batch and a normalised payload", async () => {
    useClient({
      rpc: vi.fn(() => Promise.resolve({ data: [{ ...OUTBOX_ROW, payload: null }], error: null })),
    });

    const result = await claimOutboxBatch({
      workerId: "worker-1",
      limit: 5,
      nowIso: "2026-12-16T10:00:00.000Z",
    });

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data[0]?.payload).toEqual({});
    }
  });

  it("fails on an RPC error or without a client", async () => {
    useClient({ rpc: vi.fn(() => Promise.resolve({ data: null, error: { message: "boom" } })) });

    await expect(
      claimOutboxBatch({ workerId: "w", limit: 5, nowIso: "2026-12-16T10:00:00.000Z" }),
    ).resolves.toEqual({ status: "error" });

    useClient(null);

    await expect(
      claimOutboxBatch({ workerId: "w", limit: 5, nowIso: "2026-12-16T10:00:00.000Z" }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("owned-row transitions", () => {
  it("marks the send started only for the owning worker", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await expect(
      markOutboxSendStarted({ id: "outbox-1", workerId: "worker-1", nowIso: "T1" }),
    ).resolves.toEqual({ status: "ok", data: true });
    expect(query.update).toHaveBeenCalledWith({ send_started_at: "T1", locked_at: "T1" });
    expect(query.eq).toHaveBeenCalledWith("id", "outbox-1");
    expect(query.eq).toHaveBeenCalledWith("status", "processing");
    expect(query.eq).toHaveBeenCalledWith("locked_by", "worker-1");
    expect(query.is).toHaveBeenCalledWith("send_started_at", null);
  });

  it("reports a lost lease when no row matched", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: [], error: null })) });

    await expect(
      markOutboxSent({ id: "outbox-1", workerId: "worker-1", providerMessageId: "p", nowIso: "T1" }),
    ).resolves.toEqual({ status: "ok", data: false });
  });

  it("scrubs raw-token material when a terminal mark carries the payload", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await markOutboxSent({
      id: "outbox-1",
      workerId: "worker-1",
      providerMessageId: "provider-1",
      nowIso: "T1",
      payload: {
        calendar_line: "Add to calendar: https://example.test/x?token=raw-secret",
        manage_token: "raw-secret",
        amountPaise: 10000,
      },
    });

    expect(query.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "sent",
        payload: { calendar_line: "", manage_token: "[redacted]", amountPaise: 10000 },
      }),
    );
    expect(JSON.stringify(query.update.mock.calls)).not.toContain("raw-secret");
  });

  it("marks a sent row with the provider id and timestamp", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await markOutboxSent({
      id: "outbox-1",
      workerId: "worker-1",
      providerMessageId: "provider-1",
      nowIso: "T1",
    });

    expect(query.update).toHaveBeenCalledWith({
      status: "sent",
      sent_at: "T1",
      provider_message_id: "provider-1",
      locked_at: null,
      locked_by: null,
    });
  });

  it("retries by rescheduling and clearing the send marker", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await markOutboxRetry({
      id: "outbox-1",
      workerId: "worker-1",
      scheduledAtIso: "T2",
      error: "provider down",
    });

    expect(query.update).toHaveBeenCalledWith({
      status: "pending",
      scheduled_at: "T2",
      last_error: "provider down",
      locked_at: null,
      locked_by: null,
      send_started_at: null,
    });
  });

  it("defers without consuming the attempt", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await deferOutboxRow({
      id: "outbox-1",
      workerId: "worker-1",
      scheduledAtIso: "T2",
      attempts: 3,
      reason: "quiet_hours",
    });

    expect(query.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending", attempts: 2, last_error: "quiet_hours" }),
    );
  });

  it("records a skip reason", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await markOutboxSkipped({ id: "outbox-1", workerId: "worker-1", reason: "booking_consent_missing" });

    expect(query.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "skipped", last_error: "booking_consent_missing" }),
    );
  });
});

describe("stale leases", () => {
  it("lists processing rows older than the cutoff", async () => {
    const query = thenableQuery({
      data: [
        {
          id: "outbox-1",
          locked_by: "worker-1",
          attempts: 2,
          max_attempts: 3,
          send_started_at: "T1",
        },
        {
          id: "outbox-2",
          locked_by: null,
          attempts: 1,
          max_attempts: 3,
          send_started_at: null,
        },
      ],
      error: null,
    });
    useClient({ from: vi.fn(() => query) });

    await expect(
      listStaleOutboxLeases({ lockedBeforeIso: "T0", limit: 10 }),
    ).resolves.toEqual({
      status: "ok",
      data: [
        {
          id: "outbox-1",
          lockedBy: "worker-1",
          attempts: 2,
          maxAttempts: 3,
          sendStartedAt: "T1",
          payload: {},
        },
        { id: "outbox-2", lockedBy: "", attempts: 1, maxAttempts: 3, sendStartedAt: null, payload: {} },
      ],
    });
    expect(query.lt).toHaveBeenCalledWith("locked_at", "T0");
    expect(query.eq).toHaveBeenCalledWith("status", "processing");
  });

  it("requeues only leases that never sent", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await requeueStaleOutboxLease({ id: "outbox-1", lockedBy: "worker-1", error: "lease" });

    expect(query.is).toHaveBeenCalledWith("send_started_at", null);
  });

  it("dead-letters a started send and an exhausted unsent lease with different guards", async () => {
    const started = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => started) });

    await failStaleOutboxLease({
      id: "outbox-1",
      lockedBy: "worker-1",
      error: "unknown",
      sendStarted: true,
    });

    expect(started.not).toHaveBeenCalledWith("send_started_at", "is", null);
    expect(started.is).not.toHaveBeenCalled();

    const unsent = thenableQuery({ data: [{ id: "outbox-2" }], error: null });
    useClient({ from: vi.fn(() => unsent) });

    await failStaleOutboxLease({
      id: "outbox-2",
      lockedBy: "worker-1",
      error: "exhausted",
      sendStarted: false,
    });

    expect(unsent.is).toHaveBeenCalledWith("send_started_at", null);
    expect(unsent.not).not.toHaveBeenCalled();
  });

  it("scrubs the payload when dead-lettering a stale lease", async () => {
    const query = thenableQuery({ data: [{ id: "outbox-1" }], error: null });
    useClient({ from: vi.fn(() => query) });

    await failStaleOutboxLease({
      id: "outbox-1",
      lockedBy: "worker-1",
      error: "unknown",
      sendStarted: true,
      payload: { calendar_line: "Add to calendar: https://example.test/x?token=raw-secret" },
    });

    expect(query.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", payload: { calendar_line: "" } }),
    );
  });
});

describe("delivery log and lookups", () => {
  it("inserts a delivery event", async () => {
    const query = thenableQuery({ data: null, error: null });
    useClient({ from: vi.fn(() => query) });

    await expect(
      insertOutboxDeliveryEvent({
        outboxId: "outbox-1",
        eventType: "sent",
        status: "sent",
        occurredAtIso: "T1",
        providerMessageId: "provider-1",
        payload: { attempts: 1 },
      }),
    ).resolves.toEqual({ status: "ok", data: true });
    expect(query.insert).toHaveBeenCalledWith({
      outbox_id: "outbox-1",
      event_type: "sent",
      status: "sent",
      occurred_at: "T1",
      provider_message_id: "provider-1",
      error: null,
      payload: { attempts: 1 },
    });
  });

  it("returns a template with its body, locale and ordered variables, or null", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({
          data: {
            id: "template-1",
            code: "a12_payment_receipt",
            name: "A12",
            channel: "whatsapp",
            language: "en",
            body: "Hi {{customer_name}}",
            variables: ["customer_name", 7, "amount"],
            provider_template_name: "a12_payment_receipt",
            is_active: true,
          },
          error: null,
        }),
      ),
    });

    await expect(findOutboxTemplate("template-1")).resolves.toEqual({
      status: "ok",
      data: {
        id: "template-1",
        code: "a12_payment_receipt",
        name: "A12",
        channel: "whatsapp",
        language: "en",
        body: "Hi {{customer_name}}",
        variables: ["customer_name", "amount"],
        providerTemplateName: "a12_payment_receipt",
        isActive: true,
      },
    });

    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: null })) });

    await expect(findOutboxTemplate("missing")).resolves.toEqual({ status: "ok", data: null });
  });

  it("returns the appointment status and start", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({
          data: { id: "appointment-1", status: "confirmed", starts_at: "T1" },
          error: null,
        }),
      ),
    });

    await expect(findOutboxAppointment("appointment-1")).resolves.toEqual({
      status: "ok",
      data: { id: "appointment-1", status: "confirmed", startsAt: "T1" },
    });
  });

  it("lists marketing send times and drops nulls", async () => {
    const query = thenableQuery({
      data: [{ sent_at: "T2" }, { sent_at: null }],
      error: null,
    });
    useClient({ from: vi.fn(() => query) });

    await expect(listMarketingSentAt("customer-1", "T0")).resolves.toEqual({
      status: "ok",
      data: ["T2"],
    });
    expect(query.eq).toHaveBeenCalledWith("message_kind", "marketing");
    expect(query.gte).toHaveBeenCalledWith("sent_at", "T0");
  });
});
