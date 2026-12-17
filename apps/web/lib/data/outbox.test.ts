import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import { enqueueNotification, findAutomationRuleByCode, findMessageTemplateById } from "./outbox";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/payments.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    eq: vi.fn(() => builder),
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

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("automation lookup", () => {
  it("maps a rule by code", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({
          data: {
            id: "rule-1",
            code: "a12_payment_receipt",
            name: "A12 payment and receipt",
            trigger_event: "payment.captured",
            channel: "whatsapp",
            template_id: "template-1",
            timing_offset_minutes: 0,
            is_enabled: false,
          },
          error: null,
        }),
      ),
    });

    await expect(findAutomationRuleByCode("a12_payment_receipt")).resolves.toEqual({
      status: "ok",
      data: {
        id: "rule-1",
        code: "a12_payment_receipt",
        name: "A12 payment and receipt",
        triggerEvent: "payment.captured",
        channel: "whatsapp",
        templateId: "template-1",
        timingOffsetMinutes: 0,
        isEnabled: false,
      },
    });
  });

  it("returns null when the rule does not exist", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: null })) });

    await expect(findAutomationRuleByCode("missing")).resolves.toEqual({
      status: "ok",
      data: null,
    });
  });

  it("maps a template and rejects an unknown channel to whatsapp", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({
          data: {
            id: "template-1",
            code: "a13_refund",
            name: "A13 refund",
            channel: "carrier-pigeon",
            is_active: true,
          },
          error: null,
        }),
      ),
    });

    await expect(findMessageTemplateById("template-1")).resolves.toEqual({
      status: "ok",
      data: {
        id: "template-1",
        code: "a13_refund",
        name: "A13 refund",
        channel: "whatsapp",
        isActive: true,
      },
    });
  });
});

describe("enqueueNotification", () => {
  const INPUT = {
    dedupeKey: `a12_payment_receipt:appointment-1:payment-1`,
    customerId: "customer-1",
    appointmentId: "appointment-1",
    templateId: "template-1",
    channel: "whatsapp" as const,
    recipient: "+919876543210",
    payload: { paymentId: "payment-1" },
    scheduledAt: "2026-12-15T10:00:00.000Z",
  };

  it("inserts one row", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: { id: "outbox-1" }, error: null })) });

    await expect(enqueueNotification(INPUT)).resolves.toEqual({
      status: "ok",
      data: { id: "outbox-1", inserted: true },
    });
  });

  it("returns the existing row for a duplicate dedupe key", async () => {
    const from = vi
      .fn()
      .mockReturnValueOnce(thenableQuery({ data: null, error: { code: "23505" } }))
      .mockReturnValueOnce(thenableQuery({ data: { id: "outbox-1" }, error: null }));

    useClient({ from });

    await expect(enqueueNotification(INPUT)).resolves.toEqual({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });
  });

  it("fails without a client", async () => {
    useClient(null);

    await expect(enqueueNotification(INPUT)).resolves.toEqual({ status: "error" });
  });
});
