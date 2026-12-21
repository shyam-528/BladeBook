import { beforeEach, describe, expect, it, vi } from "vitest";

const bookingData = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  findCustomerById: vi.fn(),
  findStaffName: vi.fn(),
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
  listAppointmentServices: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const automationData = vi.hoisted(() => ({
  cancelPendingMessages: vi.fn(),
  findStaffContact: vi.fn(),
  listPendingMessages: vi.fn(),
}));

vi.mock("@/lib/data/automation", () => automationData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

import {
  enqueueBookingChangeNotice,
  enqueueBookingConfirmation,
  supersedePendingReminders,
} from "./booking-automation";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const STARTS_AT = "2026-12-18T04:30:00.000Z";
const TOKEN = "manage-token-123";

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    status: "confirmed",
    manageTokenHash: "hash",
    holdExpiresAt: null,
    customerId: CUSTOMER_ID,
    staffId: STAFF_ID,
    startsAt: STARTS_AT,
    blockedUntil: "2026-12-18T05:05:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    ...overrides,
  };
}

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
  bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  bookingData.findCustomerById.mockResolvedValue({
    status: "ok",
    data: { id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" },
  });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  bookingData.listAppointmentServices.mockResolvedValue({
    status: "ok",
    data: [
      {
        serviceId: "service-1",
        serviceName: "Haircut",
        pricePaise: 20000,
        durationMinutes: 30,
        quantity: 1,
      },
    ],
  });
  outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: rule() });
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  automationData.listPendingMessages.mockResolvedValue({ status: "ok", data: [] });
  automationData.cancelPendingMessages.mockResolvedValue({ status: "ok", data: 0 });
  automationData.findStaffContact.mockResolvedValue({
    status: "ok",
    data: { id: STAFF_ID, displayName: "Barber A", mobile: "+919100000003", email: null },
  });
  templatesData.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });
});

describe("enqueueBookingConfirmation (A1)", () => {
  it("queues one confirmation with the manage link and the calendar file link", async () => {
    const outcome = await enqueueBookingConfirmation({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      manageToken: TOKEN,
      now: NOW,
    });

    expect(outcome).toBe("enqueued");
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);

    const input = outboxData.enqueueNotification.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(input).toMatchObject({
      dedupeKey: `a1_booking_confirmation:${APPOINTMENT_ID}`,
      customerId: CUSTOMER_ID,
      appointmentId: APPOINTMENT_ID,
      templateId: "template-1",
      channel: "whatsapp",
      recipient: "+919876543210",
      scheduledAt: NOW.toISOString(),
    });
    // Payload keys are the template's variable names (message_templates.variables).
    expect(input.payload).toMatchObject({
      startsAt: STARTS_AT,
      staff_name: "Barber A",
      services: "Haircut",
      amountPaise: 20000,
      manage_url: "http://localhost:3000/my-bookings",
      calendar_line: expect.stringContaining(
        `/api/v1/bookings/${APPOINTMENT_ID}/calendar.ics?token=${TOKEN}`,
      ),
    });
  });

  it("leaves the calendar line empty when the raw token is no longer known", async () => {
    await enqueueBookingConfirmation({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      now: NOW,
    });

    const input = outboxData.enqueueNotification.mock.calls[0]?.[0] as {
      payload: Record<string, unknown>;
    };

    expect(input.payload.calendar_line).toBe("");
  });

  it("is a duplicate, not a second row, when the key already exists", async () => {
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    await expect(
      enqueueBookingConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        manageToken: TOKEN,
        now: NOW,
      }),
    ).resolves.toBe("duplicate");
  });

  it("skips a booking that is not confirmed", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "held" }),
    });

    await expect(
      enqueueBookingConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        now: NOW,
      }),
    ).resolves.toBe("skipped");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("never throws and reports a failed queue write", async () => {
    outboxData.enqueueNotification.mockResolvedValue({ status: "error" });

    await expect(
      enqueueBookingConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        now: NOW,
      }),
    ).resolves.toBe("failed");
    // The failure is audited (identifiers + error code only), not discarded.
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith({
      action: "automation.enqueue_failed",
      entityTable: "appointments",
      entityId: APPOINTMENT_ID,
      actorRole: "system",
      after: {
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        ruleCode: "a1_booking_confirmation",
        dedupeKey: `a1_booking_confirmation:${APPOINTMENT_ID}`,
        errorCode: "enqueue_failed",
        retryable: true,
      },
    });
    expect(JSON.stringify(bookingData.insertAuditLog.mock.calls)).not.toContain("9876543210");
    expect(JSON.stringify(bookingData.insertAuditLog.mock.calls)).not.toContain("Asha");
  });

  it("writes no audit row when the enqueue succeeds or is a duplicate", async () => {
    await enqueueBookingConfirmation({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      now: NOW,
    });

    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });
    await enqueueBookingConfirmation({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      now: NOW,
    });

    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("fails closed and audits when the A1 rule row is missing", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

    await expect(
      enqueueBookingConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        now: NOW,
      }),
    ).resolves.toBe("failed");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.enqueue_failed",
        entityId: APPOINTMENT_ID,
        after: expect.objectContaining({
          ruleCode: "a1_booking_confirmation",
          errorCode: "prerequisite_failed",
        }),
      }),
    );
  });

  it("audits a prerequisite failure (customer row cannot be read)", async () => {
    bookingData.findCustomerById.mockResolvedValue({ status: "error" });

    await expect(
      enqueueBookingConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        now: NOW,
      }),
    ).resolves.toBe("failed");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({ errorCode: "prerequisite_failed" }),
      }),
    );
  });
});

describe("supersedePendingReminders", () => {
  it("cancels pending A2/A3 rows only", async () => {
    automationData.listPendingMessages.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "outbox-a1",
          dedupeKey: `a1_booking_confirmation:${APPOINTMENT_ID}`,
          scheduledAt: NOW.toISOString(),
        },
        {
          id: "outbox-a2",
          dedupeKey: `a2_day_before_reminder:${APPOINTMENT_ID}:100`,
          scheduledAt: NOW.toISOString(),
        },
        {
          id: "outbox-a3",
          dedupeKey: `a3_final_reminder:${APPOINTMENT_ID}:100`,
          scheduledAt: NOW.toISOString(),
        },
        {
          id: "outbox-a12",
          dedupeKey: `a12_payment_receipt:${APPOINTMENT_ID}:payment-1`,
          scheduledAt: NOW.toISOString(),
        },
      ],
    });
    automationData.cancelPendingMessages.mockResolvedValue({ status: "ok", data: 2 });

    await expect(supersedePendingReminders(APPOINTMENT_ID)).resolves.toBe(2);
    expect(automationData.cancelPendingMessages).toHaveBeenCalledWith({
      ids: ["outbox-a2", "outbox-a3"],
      reason: "superseded_by_booking_change",
    });
  });

  it("writes nothing when no reminder is pending", async () => {
    await expect(supersedePendingReminders(APPOINTMENT_ID)).resolves.toBe(0);
    expect(automationData.cancelPendingMessages).not.toHaveBeenCalled();
  });
});

describe("enqueueBookingChangeNotice (A4)", () => {
  const PENDING = [
    {
      id: "outbox-a2",
      dedupeKey: `a2_day_before_reminder:${APPOINTMENT_ID}:100`,
      scheduledAt: NOW.toISOString(),
    },
    {
      id: "outbox-a3",
      dedupeKey: `a3_final_reminder:${APPOINTMENT_ID}:100`,
      scheduledAt: NOW.toISOString(),
    },
  ];

  beforeEach(() => {
    automationData.listPendingMessages.mockResolvedValue({ status: "ok", data: PENDING });
    automationData.cancelPendingMessages.mockResolvedValue({ status: "ok", data: 2 });
  });

  it("supersedes the old reminders and queues the customer and barber notices", async () => {
    outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) =>
      code === "a4_barber_change"
        ? { status: "ok", data: rule({ code, templateId: "template-barber" }) }
        : { status: "ok", data: rule({ code, templateId: "template-customer" }) },
    );

    const outcome = await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "rescheduled",
      previousStartsAt: "2026-12-17T04:30:00.000Z",
      now: NOW,
    });

    expect(outcome.superseded).toBe(2);
    expect(outcome.customer).toBe("enqueued");
    expect(outcome.barber).toBe("enqueued");

    const calls = outboxData.enqueueNotification.mock.calls.map(
      (call) => call[0] as Record<string, unknown>,
    );
    const customer = calls.find((call) => String(call.dedupeKey).startsWith("a4_booking_change:"));
    const barber = calls.find((call) => String(call.dedupeKey).startsWith("a4_barber_change:"));

    expect(customer).toMatchObject({
      customerId: CUSTOMER_ID,
      recipient: "+919876543210",
      templateId: "template-customer",
    });
    expect(customer?.dedupeKey).toBe(
      `a4_booking_change:${APPOINTMENT_ID}:rescheduled:${Math.floor(Date.parse(STARTS_AT) / 1000)}`,
    );
    expect(customer?.payload).toMatchObject({
      changeType: "rescheduled",
      change_summary: expect.stringContaining("moved from"),
    });

    expect(barber).toMatchObject({
      customerId: null,
      recipient: "+919100000003",
      channel: "whatsapp",
      templateId: "template-barber",
    });
    expect(barber?.payload).toMatchObject({
      staff_name: "Barber A",
      customer_name: "Asha",
      changeType: "rescheduled",
    });
  });

  it("uses the cancelled key and the old time for a cancel", async () => {
    await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "cancelled",
      previousStartsAt: STARTS_AT,
      now: NOW,
    });

    const keys = outboxData.enqueueNotification.mock.calls.map(
      (call) => (call[0] as { dedupeKey: string }).dedupeKey,
    );

    expect(keys).toContain(`a4_booking_change:${APPOINTMENT_ID}:cancelled`);
    expect(keys).toContain(`a4_barber_change:${APPOINTMENT_ID}:cancelled`);

    const customer = outboxData.enqueueNotification.mock.calls
      .map((call) => call[0] as { dedupeKey: string; payload: Record<string, unknown> })
      .find((call) => call.dedupeKey.startsWith("a4_booking_change:"));

    expect(customer?.payload.change_summary).toContain("was cancelled");
  });

  it("skips the barber notice when the barber has no contact address", async () => {
    automationData.findStaffContact.mockResolvedValue({
      status: "ok",
      data: { id: STAFF_ID, displayName: "Barber A", mobile: null, email: null },
    });

    const outcome = await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "cancelled",
      previousStartsAt: STARTS_AT,
      now: NOW,
    });

    expect(outcome.barber).toBe("skipped");
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);
  });

  it("routes the barber notice to email when only an email exists", async () => {
    automationData.findStaffContact.mockResolvedValue({
      status: "ok",
      data: { id: STAFF_ID, displayName: "Barber A", mobile: null, email: "barber@example.test" },
    });

    await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "cancelled",
      previousStartsAt: STARTS_AT,
      now: NOW,
    });

    const barber = outboxData.enqueueNotification.mock.calls
      .map((call) => call[0] as { dedupeKey: string; channel: string; recipient: string })
      .find((call) => call.dedupeKey.startsWith("a4_barber_change:"));

    expect(barber).toMatchObject({
      channel: "email",
      recipient: "barber@example.test",
    });
  });

  it("audits each failed A4 enqueue (customer and barber) without personal data", async () => {
    outboxData.enqueueNotification.mockResolvedValue({ status: "error" });

    const outcome = await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "cancelled",
      previousStartsAt: STARTS_AT,
      now: NOW,
    });

    expect(outcome.customer).toBe("failed");
    expect(outcome.barber).toBe("failed");

    const audits = bookingData.insertAuditLog.mock.calls.map((call) => call[0] as Record<string, unknown>);

    expect(audits).toHaveLength(2);
    expect(audits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "automation.enqueue_failed",
          entityId: APPOINTMENT_ID,
          after: expect.objectContaining({
            appointmentId: APPOINTMENT_ID,
            ruleCode: "a4_booking_change",
            dedupeKey: `a4_booking_change:${APPOINTMENT_ID}:cancelled`,
            recipientKind: "customer",
            errorCode: "enqueue_failed",
          }),
        }),
        expect.objectContaining({
          action: "automation.enqueue_failed",
          entityId: APPOINTMENT_ID,
          after: expect.objectContaining({
            appointmentId: APPOINTMENT_ID,
            ruleCode: "a4_barber_change",
            dedupeKey: `a4_barber_change:${APPOINTMENT_ID}:cancelled`,
            recipientKind: "barber",
            errorCode: "enqueue_failed",
          }),
        }),
      ]),
    );
    expect(JSON.stringify(audits)).not.toContain("9876543210");
    expect(JSON.stringify(audits)).not.toContain("Asha");
  });

  it("audits a supersede failure while still queueing the notices", async () => {
    automationData.listPendingMessages.mockResolvedValue({ status: "error" });

    const outcome = await enqueueBookingChangeNotice({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      change: "cancelled",
      previousStartsAt: STARTS_AT,
      now: NOW,
    });

    expect(outcome.superseded).toBe(0);
    expect(outcome.customer).toBe("enqueued");
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.enqueue_failed",
        entityId: APPOINTMENT_ID,
        after: expect.objectContaining({ errorCode: "supersede_failed" }),
      }),
    );
  });
});
