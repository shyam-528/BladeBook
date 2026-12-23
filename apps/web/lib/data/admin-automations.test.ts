import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import {
  findAutomationRuleById,
  findLatestDeliveryEventForRule,
  findStaffContactSelf,
  listAdminDeliveryEvents,
  listAutomationRules,
  listFailedOutboxMessages,
  updateAutomationRuleEnabled,
  updateAutomationRuleTiming,
} from "./admin-automations";

type Result = { data: unknown; error: unknown };

interface QueryMock {
  chain: Record<string, ReturnType<typeof vi.fn>> & {
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => unknown;
  };
  calls: Record<string, unknown[][]>;
}

/**
 * A PostgREST-like builder: every method returns the same chain, awaiting it
 * resolves the given result, and each call is recorded for assertions.
 */
function query(result: Result): QueryMock {
  const calls: Record<string, unknown[][]> = {};
  const chain: QueryMock["chain"] = {} as QueryMock["chain"];
  const methods = [
    "select",
    "order",
    "limit",
    "eq",
    "like",
    "gte",
    "lt",
    "in",
    "is",
    "update",
    "maybeSingle",
    "single",
  ];

  for (const method of methods) {
    chain[method] = vi.fn((...args: unknown[]) => {
      (calls[method] ??= []).push(args);
      return chain;
    });
  }

  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);

  return { chain, calls };
}

function clientFor(...queries: QueryMock[]) {
  const from = vi.fn();
  const queue = [...queries];

  from.mockImplementation(() => {
    const next = queue.shift();

    if (next === undefined) {
      throw new Error("Unexpected from() call");
    }

    return next.chain;
  });

  auth.createSupabaseAuthServerClient.mockResolvedValue({ from });

  return { from };
}

const RULE_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("rule reads", () => {
  it("lists every rule with its template, including disabled ones", async () => {
    const rules = query({
      data: [
        {
          id: RULE_ID,
          code: "a1_booking_confirmation",
          name: "A1 booking confirmation",
          description: "Send details.",
          trigger_event: "appointment.confirmed",
          channel: "whatsapp",
          timing_offset_minutes: 0,
          is_enabled: false,
          message_templates: [
            {
              id: "t1",
              code: "a1_booking_confirmation",
              name: "A1 booking confirmation",
              channel: "whatsapp",
              language: "en",
              body: "Hi {{customer_name}}",
              variables: ["customer_name"],
              provider_template_name: null,
              is_active: true,
            },
          ],
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          code: "demo_rule",
          name: "Demo",
          description: null,
          trigger_event: "demo.event",
          channel: null,
          timing_offset_minutes: null,
          is_enabled: true,
          message_templates: null,
        },
      ],
      error: null,
    });
    clientFor(rules);

    const result = await listAutomationRules();

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data).toHaveLength(2);
    expect(result.data[0]?.isEnabled).toBe(false);
    expect(result.data[0]?.template?.variables).toEqual(["customer_name"]);
    expect(result.data[1]?.template).toBeNull();
    expect(rules.calls.order?.[0]).toEqual(["code", { ascending: true }]);
  });

  it("finds one rule by id and returns null when it is gone", async () => {
    const found = query({
      data: {
        id: RULE_ID,
        code: "a2_day_before_reminder",
        name: "A2",
        description: null,
        trigger_event: "appointment.reminder_24h",
        channel: "whatsapp",
        timing_offset_minutes: -1440,
        is_enabled: true,
        message_templates: {
          id: "t2",
          code: "a2_day_before_reminder",
          name: "A2",
          channel: "whatsapp",
          language: "en",
          body: "Hi {{customer_name}}",
          variables: ["customer_name"],
          provider_template_name: "a2",
          is_active: true,
        },
      },
      error: null,
    });
    clientFor(found);

    const result = await findAutomationRuleById(RULE_ID);

    expect(result.status === "ok" && result.data?.timingOffsetMinutes).toBe(-1440);
    expect(found.calls.eq?.[0]).toEqual(["id", RULE_ID]);
  });

  it("reports a database error as a failed read", async () => {
    clientFor(query({ data: null, error: { message: "boom" } }));

    await expect(findAutomationRuleById(RULE_ID)).resolves.toEqual({ status: "error" });
  });
});

describe("rule writes through the session client", () => {
  it("maps the updated toggle row", async () => {
    const update = query({
      data: [{ id: RULE_ID, code: "a1_booking_confirmation", is_enabled: true }],
      error: null,
    });
    clientFor(update);

    await expect(updateAutomationRuleEnabled(RULE_ID, true)).resolves.toEqual({
      status: "ok",
      data: { id: RULE_ID, code: "a1_booking_confirmation", isEnabled: true },
    });
    expect(update.calls.update?.[0]).toEqual([{ is_enabled: true }]);
  });

  it("reports not_found when RLS or a deleted row leaves no result", async () => {
    clientFor(query({ data: [], error: null }));

    await expect(updateAutomationRuleEnabled(RULE_ID, false)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("maps the updated timing row", async () => {
    const update = query({
      data: [{ id: RULE_ID, code: "a2_day_before_reminder", timing_offset_minutes: -720 }],
      error: null,
    });
    clientFor(update);

    await expect(updateAutomationRuleTiming(RULE_ID, -720)).resolves.toEqual({
      status: "ok",
      data: { id: RULE_ID, code: "a2_day_before_reminder", timingOffsetMinutes: -720 },
    });
  });
});

describe("staff contact", () => {
  it("reads only the requested staff row", async () => {
    const staff = query({
      data: { id: RULE_ID, display_name: "Owner", mobile: "+919876543210", email: null },
      error: null,
    });
    const { from } = clientFor(staff);

    await expect(findStaffContactSelf(RULE_ID)).resolves.toEqual({
      status: "ok",
      data: { id: RULE_ID, displayName: "Owner", mobile: "+919876543210", email: null },
    });
    expect(from).toHaveBeenCalledWith("staff");
    expect(staff.calls.eq?.[0]).toEqual(["id", RULE_ID]);
  });

  it("returns null when the staff row does not exist", async () => {
    clientFor(query({ data: null, error: null }));

    await expect(findStaffContactSelf(RULE_ID)).resolves.toEqual({ status: "ok", data: null });
  });
});

describe("delivery log", () => {
  const row = {
    id: "e1",
    event_type: "failed",
    status: "failed",
    error: "raw provider text with a number +919876543210",
    occurred_at: "2026-12-21T10:00:00.000Z",
    payload: { attempts: 2, notifierCode: "provider_rejected", channel: "whatsapp" },
    notification_outbox: {
      dedupe_key: "a1_booking_confirmation:abc",
      recipient: "+919876543210",
      channel: "whatsapp",
      status: "failed",
      attempts: 2,
      max_attempts: 4,
    },
  };

  it("applies rule, status and date filters and masks the recipient", async () => {
    const events = query({ data: [row], error: null });
    clientFor(events);

    const result = await listAdminDeliveryEvents({
      ruleCode: "a1_booking_confirmation",
      status: "failed",
      fromIso: "2026-12-01T00:00:00.000Z",
      toIso: "2026-12-22T00:00:00.000Z",
      limit: 50,
    });

    expect(events.calls.like?.[0]).toEqual([
      "notification_outbox.dedupe_key",
      "a1\\_booking\\_confirmation:%",
    ]);
    expect(events.calls.eq?.[0]).toEqual(["status", "failed"]);
    expect(events.calls.gte?.[0]).toEqual(["occurred_at", "2026-12-01T00:00:00.000Z"]);
    expect(events.calls.lt?.[0]).toEqual(["occurred_at", "2026-12-22T00:00:00.000Z"]);
    expect(events.calls.limit?.[0]).toEqual([50]);

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    const event = result.data[0];

    expect(event?.ruleCode).toBe("a1_booking_confirmation");
    expect(event?.recipientMasked).toBe("+91 ••••• 3210");
    expect(event?.errorCode).toBe("provider_rejected");
    expect(event?.channel).toBe("whatsapp");
    expect(event?.attempt).toBe(2);
    expect(JSON.stringify(result)).not.toContain("+919876543210");
    expect(JSON.stringify(result)).not.toContain("raw provider text");
  });

  it("escapes LIKE wildcards so a rule code is matched literally", async () => {
    const events = query({ data: [], error: null });
    clientFor(events);

    await listAdminDeliveryEvents({
      ruleCode: "a1%_x",
      status: null,
      fromIso: null,
      toIso: null,
      limit: 50,
    });

    expect(events.calls.like?.[0]).toEqual([
      "notification_outbox.dedupe_key",
      "a1\\%\\_x:%",
    ]);
  });

  it("adds no filters when the log is unfiltered", async () => {
    const events = query({ data: [], error: null });
    clientFor(events);

    await listAdminDeliveryEvents({
      ruleCode: null,
      status: null,
      fromIso: null,
      toIso: null,
      limit: 50,
    });

    expect(events.calls.like).toBeUndefined();
    expect(events.calls.eq).toBeUndefined();
    expect(events.calls.gte).toBeUndefined();
    expect(events.calls.lt).toBeUndefined();
  });

  it("returns the latest event of one rule", async () => {
    const events = query({
      data: [
        {
          ...row,
          status: "sent",
          event_type: "sent",
          payload: { attempts: 1, channel: "email" },
          notification_outbox: {
            dedupe_key: "a3_final_reminder:x",
            recipient: "owner@example.com",
            channel: "email",
            status: "sent",
            attempts: 1,
            max_attempts: 4,
          },
        },
      ],
      error: null,
    });
    clientFor(events);

    await expect(findLatestDeliveryEventForRule("a3_final_reminder")).resolves.toEqual({
      status: "ok",
      data: {
        status: "sent",
        eventType: "sent",
        errorCode: null,
        channel: "email",
        occurredAt: "2026-12-21T10:00:00.000Z",
      },
    });
    expect(events.calls.like?.[0]).toEqual([
      "notification_outbox.dedupe_key",
      "a3\\_final\\_reminder:%",
    ]);
  });

  it("lists failed outbox rows with a masked recipient and a short error code", async () => {
    const failed = query({
      data: [
        {
          id: "o1",
          dedupe_key: "a2_day_before_reminder:b1:2026-12-20",
          channel: "whatsapp",
          recipient: "+919876543210",
          status: "failed",
          attempts: 4,
          max_attempts: 4,
          last_error: "channel_unavailable: recipient_invalid +919876543210",
          updated_at: "2026-12-21T09:00:00.000Z",
        },
      ],
      error: null,
    });
    clientFor(failed);

    const result = await listFailedOutboxMessages({
      ruleCode: "a2_day_before_reminder",
      fromIso: null,
      toIso: null,
      limit: 25,
    });

    expect(failed.calls.eq?.[0]).toEqual(["status", "failed"]);
    expect(failed.calls.like?.[0]).toEqual(["dedupe_key", "a2\\_day\\_before\\_reminder:%"]);

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data[0]).toMatchObject({
      ruleCode: "a2_day_before_reminder",
      deadLettered: true,
      lastErrorCode: "channel_unavailable",
      recipientMasked: "+91 ••••• 3210",
    });
    expect(JSON.stringify(result)).not.toContain("+919876543210");
  });
});
