import { beforeEach, describe, expect, it, vi } from "vitest";

const bookingData = vi.hoisted(() => ({
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const outboxData = vi.hoisted(() => ({ findAutomationRuleByCode: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outboxData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

import { recordAutomationEnqueueFailure, resolveRuleMessage } from "./automation-message";

function rule(overrides: Record<string, unknown> = {}) {
  return {
    id: "rule-1",
    code: "a1_booking_confirmation",
    name: "A1",
    triggerEvent: "appointment.confirmed",
    channel: "whatsapp",
    templateId: "template-1",
    timingOffsetMinutes: 0,
    isEnabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: rule() });
  templatesData.findActiveTemplate.mockResolvedValue({
    status: "ok",
    data: { id: "template-by-code", code: "a1_booking_confirmation" },
  });
});

describe("resolveRuleMessage", () => {
  it("fails closed when the rule row is missing, even if a template by code exists", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

    await expect(
      resolveRuleMessage("a1_booking_confirmation", "a1_booking_confirmation"),
    ).resolves.toEqual({ status: "error" });
    expect(templatesData.findActiveTemplate).not.toHaveBeenCalled();
  });

  it("fails when the rule cannot be read", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "error" });

    await expect(
      resolveRuleMessage("a1_booking_confirmation", "a1_booking_confirmation"),
    ).resolves.toEqual({ status: "error" });
  });

  it("uses the rule's own template and channel when it has one", async () => {
    await expect(
      resolveRuleMessage("a1_booking_confirmation", "a1_booking_confirmation"),
    ).resolves.toEqual({
      status: "ok",
      data: { templateId: "template-1", channel: "whatsapp" },
    });
    expect(templatesData.findActiveTemplate).not.toHaveBeenCalled();
  });

  it("still falls back to the active template by code for an existing rule", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule({ templateId: null, channel: "email" }),
    });

    await expect(
      resolveRuleMessage("a1_booking_confirmation", "a1_booking_confirmation"),
    ).resolves.toEqual({
      status: "ok",
      data: { templateId: "template-by-code", channel: "email" },
    });
  });
});

describe("recordAutomationEnqueueFailure", () => {
  it("writes only identifiers, the rule code and the error code", async () => {
    await recordAutomationEnqueueFailure({
      entityTable: "appointments",
      entityId: "appointment-1",
      appointmentId: "appointment-1",
      paymentId: "payment-1",
      customerId: "customer-1",
      ruleCode: "a12_payment_receipt",
      dedupeKey: "a12_payment_receipt:appointment-1:payment-1",
      errorCode: "enqueue_failed",
    });

    expect(bookingData.insertAuditLog).toHaveBeenCalledWith({
      action: "automation.enqueue_failed",
      entityTable: "appointments",
      entityId: "appointment-1",
      actorRole: "system",
      after: {
        appointmentId: "appointment-1",
        paymentId: "payment-1",
        customerId: "customer-1",
        ruleCode: "a12_payment_receipt",
        dedupeKey: "a12_payment_receipt:appointment-1:payment-1",
        errorCode: "enqueue_failed",
        retryable: true,
      },
    });
  });

  it("never throws when the audit write fails", async () => {
    bookingData.insertAuditLog.mockResolvedValue({ status: "error" });

    await expect(
      recordAutomationEnqueueFailure({
        entityTable: "appointments",
        entityId: "appointment-1",
        ruleCode: "a1_booking_confirmation",
        errorCode: "enqueue_failed",
      }),
    ).resolves.toBeUndefined();
  });
});
