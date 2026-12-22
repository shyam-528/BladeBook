import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  findAutomationRuleById: vi.fn(),
  findLatestDeliveryEventForRule: vi.fn(),
  findStaffContactSelf: vi.fn(),
  listAdminDeliveryEvents: vi.fn(),
  listAutomationRules: vi.fn(),
  listFailedOutboxMessages: vi.fn(),
  updateAutomationRuleEnabled: vi.fn(),
  updateAutomationRuleTiming: vi.fn(),
}));
const audit = vi.hoisted(() => ({ insertAuditLog: vi.fn() }));
const notifierFactory = vi.hoisted(() => ({ selectNotifier: vi.fn() }));

vi.mock("@/lib/data/admin-automations", () => data);
vi.mock("@/lib/data/booking", () => audit);
vi.mock("@/lib/integrations/notifier-factory", () => notifierFactory);

import type { AutomationRuleRecord } from "@/lib/data/admin-automations";
import type { NotificationChannel } from "@/lib/integrations/notifier";

import {
  loadAutomations,
  sendTestAutomationMessage,
  setAutomationEnabled,
  updateAutomationTiming,
} from "./admin-automations";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const RECEPTIONIST = { staffId: "staff-desk", displayName: "Desk", role: "receptionist" as const };
const BARBER = { staffId: "staff-barber", displayName: "Barber", role: "barber" as const };
const RULE_ID = "11111111-1111-4111-8111-111111111111";
const MONEY_ID = "22222222-2222-4222-8222-222222222222";

function rule(overrides: Partial<AutomationRuleRecord> = {}): AutomationRuleRecord {
  return {
    id: RULE_ID,
    code: "a1_booking_confirmation",
    name: "A1 booking confirmation",
    description: "Send booking details.",
    triggerEvent: "appointment.confirmed",
    channel: "whatsapp",
    timingOffsetMinutes: 0,
    isEnabled: true,
    template: {
      id: "t1",
      code: "a1_booking_confirmation",
      name: "A1 booking confirmation",
      channel: "whatsapp",
      language: "en",
      body: "Hi {{customer_name}}, your booking is {{appointment_time}}.",
      variables: ["customer_name", "appointment_time"],
      providerTemplateName: "a1_booking_confirmation",
      isActive: true,
    },
    ...overrides,
  };
}

const TIMED_RULE = rule({
  id: "33333333-3333-4333-8333-333333333333",
  code: "a2_day_before_reminder",
  name: "A2 day-before reminder",
  timingOffsetMinutes: -1440,
  template: {
    id: "t2",
    code: "a2_day_before_reminder",
    name: "A2 day-before reminder",
    channel: "whatsapp",
    language: "en",
    body: "Hi {{customer_name}}, reminder for {{appointment_time}}.",
    variables: ["customer_name", "appointment_time"],
    providerTemplateName: null,
    isActive: true,
  },
});

const MONEY_RULE = rule({
  id: MONEY_ID,
  code: "a12_payment_receipt",
  name: "A12 payment and receipt",
  triggerEvent: "payment.captured",
  isEnabled: false,
});

let notifier: { channels: readonly NotificationChannel[]; send: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
  notifier = {
    channels: ["whatsapp", "email"],
    send: vi.fn().mockResolvedValue({ status: "sent", providerMessageId: "fake-1" }),
  };
  notifierFactory.selectNotifier.mockReturnValue(notifier);
  audit.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  data.listAutomationRules.mockResolvedValue({
    status: "ok",
    data: [rule(), TIMED_RULE, MONEY_RULE],
  });
  data.findLatestDeliveryEventForRule.mockResolvedValue({ status: "ok", data: null });
  data.listAdminDeliveryEvents.mockResolvedValue({ status: "ok", data: [] });
  data.listFailedOutboxMessages.mockResolvedValue({ status: "ok", data: [] });
  data.findAutomationRuleById.mockResolvedValue({ status: "ok", data: rule() });
  data.findStaffContactSelf.mockResolvedValue({
    status: "ok",
    data: { id: OWNER.staffId, displayName: "Owner", mobile: "+919876543210", email: null },
  });
});

describe("loadAutomations", () => {
  it("allows the owner and groups rules by catalogue section", async () => {
    const result = await loadAutomations(OWNER, { group: "booking" });

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.rules.map((row) => row.code)).toEqual([
      "a1_booking_confirmation",
      "a2_day_before_reminder",
    ]);
    expect(result.data.ruleOptions).toHaveLength(3);
    expect(result.data.hasRules).toBe(true);
    expect(data.listAutomationRules).toHaveBeenCalled();
  });

  it("shows every rule, enabled or not, for the All filter", async () => {
    const result = await loadAutomations(OWNER, { group: "all" });

    expect(result.status === "ok" && result.data.rules).toHaveLength(3);
  });

  it("filters Failures by the latest delivery outcome", async () => {
    data.findLatestDeliveryEventForRule.mockImplementation(async (code: string) =>
      code === "a1_booking_confirmation"
        ? {
            status: "ok",
            data: {
              status: "failed",
              eventType: "failed",
              errorCode: "provider_rejected",
              channel: "whatsapp",
              occurredAt: "2026-12-21T10:00:00.000Z",
            },
          }
        : { status: "ok", data: null },
    );

    const result = await loadAutomations(OWNER, { group: "failures" });

    expect(result.status === "ok" && result.data.rules.map((row) => row.code)).toEqual([
      "a1_booking_confirmation",
    ]);
  });

  it("passes rule, status and date filters to the log reads", async () => {
    await loadAutomations(OWNER, {
      logFilters: {
        rule: "a1_booking_confirmation",
        status: "failed",
        from: "2026-12-01",
        to: "2026-12-21",
      },
    });

    expect(data.listAdminDeliveryEvents).toHaveBeenCalledWith({
      ruleCode: "a1_booking_confirmation",
      status: "failed",
      fromIso: expect.any(String),
      toIso: expect.any(String),
      limit: 50,
    });
    expect(data.listFailedOutboxMessages).toHaveBeenCalledWith({
      ruleCode: "a1_booking_confirmation",
      fromIso: expect.any(String),
      toIso: expect.any(String),
      limit: 25,
    });
  });

  it("does not read the failed list when the status filter excludes it", async () => {
    await loadAutomations(OWNER, { logFilters: { status: "sent" } });

    expect(data.listFailedOutboxMessages).not.toHaveBeenCalled();
  });

  it("denies the receptionist and the barber before reading anything", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await loadAutomations(actor);

      expect(result).toEqual({
        status: "error",
        error: expect.objectContaining({ code: "FORBIDDEN" }),
      });
    }

    expect(data.listAutomationRules).not.toHaveBeenCalled();
  });

  it("reports an unavailable catalogue when a read fails", async () => {
    data.listAutomationRules.mockResolvedValue({ status: "error" });

    expect(await loadAutomations(OWNER)).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "AUTOMATION_UNAVAILABLE" }),
    });
  });
});

describe("setAutomationEnabled", () => {
  it("lets the owner switch a rule off and audits it", async () => {
    data.updateAutomationRuleEnabled.mockResolvedValue({
      status: "ok",
      data: { id: RULE_ID, code: "a1_booking_confirmation", isEnabled: false },
    });

    const result = await setAutomationEnabled(OWNER, { id: RULE_ID, isEnabled: false });

    expect(result.status).toBe("ok");
    expect(data.updateAutomationRuleEnabled).toHaveBeenCalledWith(RULE_ID, false);
    expect(audit.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.rule.disable",
        entityTable: "automation_rules",
        entityId: RULE_ID,
        actorRole: "staff_owner",
        before: { isEnabled: true },
        after: { isEnabled: false },
      }),
    );
  });

  it("audits an enable", async () => {
    data.updateAutomationRuleEnabled.mockResolvedValue({
      status: "ok",
      data: { id: RULE_ID, code: "a1_booking_confirmation", isEnabled: true },
    });

    await setAutomationEnabled(OWNER, { id: RULE_ID, isEnabled: true });

    expect(audit.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "automation.rule.enable" }),
    );
  });

  it("denies the receptionist and the barber without writing", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await setAutomationEnabled(actor, { id: RULE_ID, isEnabled: false });

      expect(result).toEqual({
        status: "error",
        error: expect.objectContaining({ code: "FORBIDDEN" }),
      });
    }

    expect(data.updateAutomationRuleEnabled).not.toHaveBeenCalled();
    expect(audit.insertAuditLog).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean value", async () => {
    const result = await setAutomationEnabled(OWNER, {
      id: RULE_ID,
      isEnabled: "yes",
    } as never);

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
    });
    expect(data.updateAutomationRuleEnabled).not.toHaveBeenCalled();
  });

  it("reports a rule that no longer exists", async () => {
    data.findAutomationRuleById.mockResolvedValue({ status: "ok", data: null });

    expect(await setAutomationEnabled(OWNER, { id: RULE_ID, isEnabled: true })).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "NOT_FOUND" }),
    });
  });
});

describe("updateAutomationTiming", () => {
  it("lets the owner save a timing inside this rule's bounds and audits it", async () => {
    data.findAutomationRuleById.mockResolvedValue({ status: "ok", data: TIMED_RULE });
    data.updateAutomationRuleTiming.mockResolvedValue({
      status: "ok",
      data: { id: TIMED_RULE.id, code: TIMED_RULE.code, timingOffsetMinutes: -720 },
    });

    const result = await updateAutomationTiming(OWNER, {
      id: TIMED_RULE.id,
      offsetMinutes: -720,
    });

    expect(result).toEqual({
      status: "ok",
      data: { code: "a2_day_before_reminder", timingOffsetMinutes: -720 },
    });
    expect(data.updateAutomationRuleTiming).toHaveBeenCalledWith(TIMED_RULE.id, -720);
    expect(audit.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.rule.timing",
        before: { timingOffsetMinutes: -1440 },
        after: { timingOffsetMinutes: -720 },
      }),
    );
  });

  it("rejects a timing outside the rule's bounds", async () => {
    data.findAutomationRuleById.mockResolvedValue({ status: "ok", data: TIMED_RULE });

    const result = await updateAutomationTiming(OWNER, {
      id: TIMED_RULE.id,
      offsetMinutes: -1,
    });

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
    });
    expect(data.updateAutomationRuleTiming).not.toHaveBeenCalled();
  });

  it("rejects editing a rule with no timing", async () => {
    const result = await updateAutomationTiming(OWNER, { id: RULE_ID, offsetMinutes: 5 });

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
    });
  });

  it("denies the receptionist and the barber without writing", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await updateAutomationTiming(actor, {
        id: TIMED_RULE.id,
        offsetMinutes: -720,
      });

      expect(result).toEqual({
        status: "error",
        error: expect.objectContaining({ code: "FORBIDDEN" }),
      });
    }

    expect(data.updateAutomationRuleTiming).not.toHaveBeenCalled();
  });
});

describe("sendTestAutomationMessage", () => {
  it("sends to the signed-in owner's own mobile, never a customer", async () => {
    const result = await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID });

    expect(data.findStaffContactSelf).toHaveBeenCalledWith(OWNER.staffId);
    expect(notifier.send).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "whatsapp",
        recipient: "+919876543210",
        templateCode: "a1_booking_confirmation",
        body: "Hi Sample Customer, your booking is Wed 09 Dec 2026 at 10:00.",
      }),
    );
    expect(result).toEqual({
      status: "ok",
      data: {
        channel: "whatsapp",
        recipientMasked: "+91 ••••• 3210",
        templateCode: "a1_booking_confirmation",
      },
    });
    expect(audit.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.test_send",
        actorRole: "staff_owner",
        after: expect.objectContaining({ ruleCode: "a1_booking_confirmation", outcome: "sent" }),
      }),
    );
  });

  it("falls back to the owner's email when there is no mobile", async () => {
    data.findStaffContactSelf.mockResolvedValue({
      status: "ok",
      data: { id: OWNER.staffId, displayName: "Owner", mobile: null, email: "owner@example.com" },
    });

    const result = await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID });

    expect(notifier.send).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "email", recipient: "owner@example.com" }),
    );
    expect(result.status === "ok" && result.data.recipientMasked).toBe("o•••@example.com");
  });

  it("explains a missing staff contact instead of sending", async () => {
    data.findStaffContactSelf.mockResolvedValue({
      status: "ok",
      data: { id: OWNER.staffId, displayName: "Owner", mobile: null, email: null },
    });

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "STAFF_CONTACT_MISSING" }),
    });
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("fails visibly when no channel is configured (production without adapters)", async () => {
    notifier.channels = [];

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "MESSAGE_CHANNEL_UNAVAILABLE" }),
    });
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("reports a permanent notifier failure with its code", async () => {
    notifier.send.mockResolvedValue({
      status: "failed",
      retryable: false,
      code: "provider_rejected",
      error: "raw provider text",
    });

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({
        code: "TEST_SEND_FAILED",
        details: { code: "provider_rejected" },
      }),
    });
  });

  it("reports an unknown outcome as a failure, never as sent", async () => {
    notifier.send.mockResolvedValue({ status: "uncertain", error: "timeout" });

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({
        code: "TEST_SEND_FAILED",
        details: { code: "unknown_outcome" },
      }),
    });
  });

  it("treats a thrown adapter as an unknown outcome", async () => {
    notifier.send.mockRejectedValue(new Error("boom"));

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({
        code: "TEST_SEND_FAILED",
        details: { code: "unknown_outcome" },
      }),
    });
  });

  it("explains a rule without a template", async () => {
    data.findAutomationRuleById.mockResolvedValue({
      status: "ok",
      data: rule({ template: null }),
    });

    expect(await sendTestAutomationMessage(OWNER, { ruleId: RULE_ID })).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "TEMPLATE_NOT_FOUND" }),
    });
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("denies the receptionist and the barber before reading a contact", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await sendTestAutomationMessage(actor, { ruleId: RULE_ID });

      expect(result).toEqual({
        status: "error",
        error: expect.objectContaining({ code: "FORBIDDEN" }),
      });
    }

    expect(data.findStaffContactSelf).not.toHaveBeenCalled();
    expect(notifier.send).not.toHaveBeenCalled();
  });
});
