import { beforeEach, describe, expect, it, vi } from "vitest";

const automationData = vi.hoisted(() => ({
  listAppointmentsInRange: vi.fn(),
  listCustomerRecipients: vi.fn(),
  listDeskContacts: vi.fn(),
}));

vi.mock("@/lib/data/automation", () => automationData);

const bookingData = vi.hoisted(() => ({
  findStaffName: vi.fn(),
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

import {
  enqueueQueueNext,
  enqueueStaffSchedule,
  enqueueWaitlistOffer,
  runBarberAbsenceAutomation,
} from "./operations-automation";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const CUSTOMER_2_ID = "d0000000-0000-4000-8000-000000000012";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const OWNER_ID = "d0000000-0000-4000-8000-000000000001";
const WAITLIST_ID = "d0000000-0000-4000-8000-000000000060";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const ENTRY_ID = "d0000000-0000-4000-8000-000000000050";
const AHEAD_ID = "d0000000-0000-4000-8000-000000000051";
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000072";
const APPOINTMENT_2_ID = "d0000000-0000-4000-8000-000000000073";
const STARTS_AT = "2026-12-17T11:00:00.000Z";

function rule(code: string) {
  return {
    id: `rule-${code}`,
    code,
    name: code,
    triggerEvent: "automation",
    channel: "whatsapp",
    templateId: `template-${code}`,
    timingOffsetMinutes: 0,
    isEnabled: true,
  };
}

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    staffId: STAFF_ID,
    status: "confirmed",
    startsAt: STARTS_AT,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
    status: "ok",
    data: rule(code),
  }));
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  templatesData.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });
  automationData.listCustomerRecipients.mockResolvedValue({
    status: "ok",
    data: [
      { id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" },
      { id: CUSTOMER_2_ID, fullName: "Ravi", mobile: "+919876543211" },
    ],
  });
  automationData.listDeskContacts.mockResolvedValue({
    status: "ok",
    data: [
      {
        id: OWNER_ID,
        displayName: "Owner",
        mobile: "+919100000001",
        email: null,
        roleCode: "owner",
      },
    ],
  });
  automationData.listAppointmentsInRange.mockResolvedValue({ status: "ok", data: [] });
});

function enqueuedInputs() {
  return outboxData.enqueueNotification.mock.calls.map(
    (call) => call[0] as { dedupeKey: string; payload: Record<string, unknown> },
  );
}

describe("enqueueWaitlistOffer (A6)", () => {
  const INPUT = {
    waitlistId: WAITLIST_ID,
    customerId: CUSTOMER_ID,
    offeredAppointmentId: HOLD_ID,
    startsAt: STARTS_AT,
    claimExpiresAt: "2026-12-17T10:15:00.000Z",
    claimMinutes: 15,
    now: NOW,
  };

  it("queues the offer once with the slot and waitlist in the key", async () => {
    const outcome = await enqueueWaitlistOffer(INPUT);

    expect(outcome).toBe("enqueued");

    const [input] = enqueuedInputs();

    expect(input).toMatchObject({
      dedupeKey: `a6_waitlist_offer:${HOLD_ID}:${WAITLIST_ID}`,
      customerId: CUSTOMER_ID,
      appointmentId: HOLD_ID,
      templateId: "template-a6_waitlist_offer",
      channel: "whatsapp",
      recipient: "+919876543210",
      scheduledAt: NOW.toISOString(),
    });
    expect(input?.payload).toMatchObject({
      startsAt: STARTS_AT,
      claim_minutes: 15,
      shop_phone: "+91 95383 29732",
    });
  });

  it("is a duplicate, not a second row, when the key already exists", async () => {
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    await expect(enqueueWaitlistOffer(INPUT)).resolves.toBe("duplicate");
  });

  it("skips a customer without a mobile number", async () => {
    automationData.listCustomerRecipients.mockResolvedValue({
      status: "ok",
      data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: "" }],
    });

    await expect(enqueueWaitlistOffer(INPUT)).resolves.toBe("skipped");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("skips when the owner switched the rule off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: { ...rule("a6_waitlist_offer"), isEnabled: false },
    });

    await expect(enqueueWaitlistOffer(INPUT)).resolves.toBe("skipped");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("fails closed as skipped (not configured) when the rule row is missing", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

    await expect(enqueueWaitlistOffer(INPUT)).resolves.toBe("skipped");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("audits a failed enqueue with identifiers and an error code only", async () => {
    outboxData.enqueueNotification.mockResolvedValue({ status: "error" });

    await expect(enqueueWaitlistOffer(INPUT)).resolves.toBe("failed");
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith({
      action: "automation.enqueue_failed",
      entityTable: "appointments",
      entityId: HOLD_ID,
      actorRole: "system",
      after: {
        appointmentId: HOLD_ID,
        customerId: CUSTOMER_ID,
        ruleCode: "a6_waitlist_offer",
        dedupeKey: `a6_waitlist_offer:${HOLD_ID}:${WAITLIST_ID}`,
        errorCode: "enqueue_failed",
        retryable: true,
      },
    });
    expect(JSON.stringify(bookingData.insertAuditLog.mock.calls)).not.toContain("9876543210");
    expect(JSON.stringify(bookingData.insertAuditLog.mock.calls)).not.toContain("Asha");
  });
});

describe("enqueueQueueNext (A9)", () => {
  const INPUT = {
    entryId: ENTRY_ID,
    aheadEntryId: AHEAD_ID,
    customerId: CUSTOMER_ID,
    ticket: "ABC123",
    position: 2,
    now: NOW,
  };

  it("queues one message per entry and person ahead", async () => {
    await expect(enqueueQueueNext(INPUT)).resolves.toBe("enqueued");

    const [input] = enqueuedInputs();

    expect(input).toMatchObject({
      dedupeKey: `a9_queue_next:${ENTRY_ID}:${AHEAD_ID}`,
      customerId: CUSTOMER_ID,
      recipient: "+919876543210",
    });
    expect(input?.payload).toMatchObject({ ticket: "ABC123", position: 2 });
  });

  it("fails closed as skipped when the A9 rule row is missing", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

    await expect(enqueueQueueNext(INPUT)).resolves.toBe("skipped");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });
});

describe("enqueueStaffSchedule (A22)", () => {
  const STAFF = {
    id: STAFF_ID,
    displayName: "Barber A",
    mobile: "+919100000003",
    email: "barber@example.test",
  };
  const INPUT = {
    staff: STAFF,
    dateKey: "2026-12-21",
    dateLabel: "Mon 21 Dec",
    appointments: [
      {
        startsAt: "2026-12-21T04:30:00.000Z",
        customerName: "Asha",
        services: "Haircut",
        status: "confirmed",
      },
    ],
    now: NOW,
  };

  it("queues one message per staff and day with the appointment lines", async () => {
    await expect(enqueueStaffSchedule(INPUT)).resolves.toBe("enqueued");

    const [input] = enqueuedInputs();

    expect(input).toMatchObject({
      dedupeKey: `a22_staff_schedule:${STAFF_ID}:2026-12-21`,
      customerId: null,
      channel: "whatsapp",
      recipient: "+919100000003",
    });
    expect(input?.payload).toMatchObject({
      staff_name: "Barber A",
      schedule_date: "Mon 21 Dec",
      appointment_count: 1,
      schedule_lines: expect.stringContaining("Asha (Haircut)"),
    });
  });

  it("routes to email when the barber has no mobile", async () => {
    await enqueueStaffSchedule({ ...INPUT, staff: { ...STAFF, mobile: null } });

    const [input] = enqueuedInputs();

    expect(input).toMatchObject({ channel: "email", recipient: "barber@example.test" });
  });
});

describe("runBarberAbsenceAutomation (A10)", () => {
  const INPUT = {
    timeOffId: "d0000000-0000-4000-8000-000000000081",
    staffId: STAFF_ID,
    startsAt: "2026-12-18T00:00:00.000Z",
    endsAt: "2026-12-18T12:00:00.000Z",
    now: NOW,
  };

  it("offers each affected customer and summarises for the owner", async () => {
    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [
        appointment(),
        appointment({ id: APPOINTMENT_2_ID, customerId: CUSTOMER_2_ID }),
      ],
    });

    const outcomes = await runBarberAbsenceAutomation(INPUT);

    expect(outcomes).toMatchObject({
      affected: 2,
      offered: 2,
      unresolved: 0,
      ownerAlerts: 1,
    });

    const inputs = enqueuedInputs();

    expect(inputs.map((row) => row.dedupeKey)).toEqual([
      `a10_barber_absence:${APPOINTMENT_ID}:${INPUT.timeOffId}`,
      `a10_barber_absence:${APPOINTMENT_2_ID}:${INPUT.timeOffId}`,
      `a10_barber_absence_owner:${INPUT.timeOffId}:${OWNER_ID}`,
    ]);

    const owner = inputs.find((row) => row.dedupeKey.startsWith("a10_barber_absence_owner:"));

    expect(owner?.payload).toMatchObject({
      staff_name: "Barber A",
      affected_count: 2,
      unresolved_lines: expect.stringContaining("none"),
    });
  });

  it("lists a customer it could not reach for the owner", async () => {
    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [
        appointment(),
        appointment({ id: APPOINTMENT_2_ID, customerId: CUSTOMER_2_ID }),
      ],
    });
    automationData.listCustomerRecipients.mockResolvedValue({
      status: "ok",
      data: [
        { id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" },
        { id: CUSTOMER_2_ID, fullName: "Ravi", mobile: "" },
      ],
    });

    const outcomes = await runBarberAbsenceAutomation(INPUT);

    expect(outcomes).toMatchObject({ affected: 2, offered: 1, unresolved: 1 });

    const owner = enqueuedInputs().find((row) =>
      row.dedupeKey.startsWith("a10_barber_absence_owner:"),
    );

    expect(owner?.payload.unresolved_lines).toContain("Ravi");
    expect(owner?.payload.unresolved_lines).toContain("no mobile number");
  });

  it("ignores cancelled and already-started appointments", async () => {
    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [
        appointment({ status: "cancelled" }),
        appointment({ id: APPOINTMENT_2_ID, startsAt: "2026-12-17T09:00:00.000Z" }),
      ],
    });

    const outcomes = await runBarberAbsenceAutomation(INPUT);

    expect(outcomes.affected).toBe(0);
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("sends nothing when no appointment overlaps the absence", async () => {
    const outcomes = await runBarberAbsenceAutomation(INPUT);

    expect(outcomes).toMatchObject({ affected: 0, offered: 0, ownerAlerts: 0 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("is idempotent: a repeated run recomputes the same keys", async () => {
    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [appointment()],
    });

    await runBarberAbsenceAutomation(INPUT);
    const firstKeys = enqueuedInputs().map((row) => row.dedupeKey);

    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });
    await runBarberAbsenceAutomation(INPUT);
    const allKeys = enqueuedInputs().map((row) => row.dedupeKey);

    expect(allKeys.slice(firstKeys.length)).toEqual(firstKeys);
  });
});
