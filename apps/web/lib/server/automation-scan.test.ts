import { beforeEach, describe, expect, it, vi } from "vitest";

const automationData = vi.hoisted(() => ({
  listCustomerRecipients: vi.fn(),
  listReminderCandidates: vi.fn(),
  listConfirmedAppointmentsMissingConfirmation: vi.fn(),
}));

vi.mock("@/lib/data/automation", () => automationData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

const customerData = vi.hoisted(() => ({ listStaffDisplayNames: vi.fn() }));

vi.mock("@/lib/data/customer", () => customerData);

const operationsScan = vi.hoisted(() => ({
  scanLateAlerts: vi.fn(),
  scanStaffSchedule: vi.fn(),
}));

vi.mock("@/lib/server/operations-scan", () => operationsScan);

const queueScan = vi.hoisted(() => ({ scanQueueUpdates: vi.fn() }));

vi.mock("@/lib/server/queue", () => queueScan);

const bookingAutomation = vi.hoisted(() => ({ enqueueBookingConfirmation: vi.fn() }));

vi.mock("@/lib/server/booking-automation", () => bookingAutomation);

const loyaltyScan = vi.hoisted(() => ({ scanVisitRewards: vi.fn() }));

vi.mock("./loyalty", () => loyaltyScan);

const retentionScan = vi.hoisted(() => ({
  emptyRetentionSummary: vi.fn(),
  scanRetentionAutomations: vi.fn(),
}));

vi.mock("./retention", () => retentionScan);

const operationsReports = vi.hoisted(() => ({
  scanOperationsAutomations: vi.fn(),
  emptyOperationsSummary: vi.fn(),
}));

vi.mock("./operations-reports", () => operationsReports);

import { queueMissingConfirmedAppointmentMessages, runDueAutomationScan } from "./automation-scan";

function emptyOperationsSummary() {
  return {
    cashUp: emptyOperationSummary("a14_daily_cash_up"),
    lowStock: emptyOperationSummary("a24_low_stock"),
    weeklyReport: emptyOperationSummary("a25_weekly_report"),
    systemWatch: {
      ...emptyOperationSummary("a26_system_watch"),
      developerAlertConfigured: false,
      backupChecks: "not_implemented" as const,
      outboxFailures: 0,
      webhookFailures: 0,
    },
    calendarSync: {
      ...emptyOperationSummary("a23_calendar_sync"),
      configured: false,
      synced: 0,
      deleted: 0,
      unchanged: 0,
      unavailable: 0,
    },
  };
}

function emptyOperationSummary(ruleCode: string) {
  return {
    ruleCode,
    enabled: true,
    due: 0,
    enqueued: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };
}

/** 10:00 UTC; a 10:00 start tomorrow is exactly 24 h away. */
const NOW = new Date("2026-12-17T10:00:00.000Z");
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const STARTS_24H = "2026-12-18T10:00:00.000Z";
const STARTS_2H = "2026-12-17T12:00:00.000Z";
const OLD_CREATED = "2026-12-10T10:00:00.000Z";

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    staffId: STAFF_ID,
    status: "confirmed",
    startsAt: STARTS_24H,
    createdAt: OLD_CREATED,
    ...overrides,
  };
}

function rule(code: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `rule-${code}`,
    code,
    name: code,
    triggerEvent: "appointment.reminder",
    channel: "whatsapp",
    templateId: `template-${code}`,
    timingOffsetMinutes: code === "a2_day_before_reminder" ? -1440 : -120,
    isEnabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
    status: "ok",
    data: rule(code),
  }));
  // A2's query runs first, then A3's.
  automationData.listReminderCandidates.mockResolvedValue({ status: "ok", data: [] });
  automationData.listConfirmedAppointmentsMissingConfirmation.mockResolvedValue({
    status: "ok",
    data: [],
  });
  bookingAutomation.enqueueBookingConfirmation.mockResolvedValue("enqueued");
  loyaltyScan.scanVisitRewards.mockResolvedValue({
    status: "ok",
    data: {
      scannedVisits: 0,
      earned: 0,
      rewards: 0,
      scannedReferrals: 0,
      referralsCredited: 0,
      failed: 0,
    },
  });
  retentionScan.scanRetentionAutomations.mockResolvedValue({
    thankYou: emptyOperationSummary("a15_thank_you_review"),
    rebooking: emptyOperationSummary("a17_rebooking_nudge"),
    winBack: emptyOperationSummary("a18_win_back"),
    festival: emptyOperationSummary("a19_festival_greeting"),
  });
  retentionScan.emptyRetentionSummary.mockReturnValue({
    thankYou: emptyOperationSummary("a15_thank_you_review"),
    rebooking: emptyOperationSummary("a17_rebooking_nudge"),
    winBack: emptyOperationSummary("a18_win_back"),
    festival: emptyOperationSummary("a19_festival_greeting"),
  });
  automationData.listCustomerRecipients.mockResolvedValue({
    status: "ok",
    data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" }],
  });
  customerData.listStaffDisplayNames.mockResolvedValue({
    status: "ok",
    data: { [STAFF_ID]: "Barber A" },
  });
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  templatesData.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });
  operationsScan.scanLateAlerts.mockResolvedValue({
    customer: emptyOperationSummary("a7_late_alert"),
    desk: emptyOperationSummary("a7_late_desk_alert"),
  });
  operationsScan.scanStaffSchedule.mockResolvedValue(emptyOperationSummary("a22_staff_schedule"));
  queueScan.scanQueueUpdates.mockResolvedValue(emptyOperationSummary("a9_queue_next"));
  operationsReports.scanOperationsAutomations.mockResolvedValue(emptyOperationsSummary());
  operationsReports.emptyOperationsSummary.mockReturnValue(emptyOperationsSummary());
});

async function scan(now: Date = NOW) {
  const result = await runDueAutomationScan({ now });
  expect(result.status).toBe("ok");

  if (result.status !== "ok") {
    throw new Error("unexpected scan error");
  }

  return result.data;
}

describe("runDueAutomationScan", () => {
  it("scans exactly the 24 h and 2 h windows from the rule timing", async () => {
    await scan();

    expect(automationData.listReminderCandidates).toHaveBeenNthCalledWith(1, {
      statuses: ["confirmed", "checked_in"],
      fromIso: NOW.toISOString(),
      toIso: "2026-12-18T10:00:00.000Z",
      limit: 50,
    });
    expect(automationData.listReminderCandidates).toHaveBeenNthCalledWith(2, {
      statuses: ["confirmed", "checked_in"],
      fromIso: NOW.toISOString(),
      toIso: "2026-12-17T12:00:00.000Z",
      limit: 50,
    });
  });

  it("follows the owner-edited timing of a rule", async () => {
    outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
      status: "ok",
      data: rule(code, { timingOffsetMinutes: code === "a2_day_before_reminder" ? -720 : -60 }),
    }));

    await scan();

    expect(automationData.listReminderCandidates).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ toIso: "2026-12-17T22:00:00.000Z" }),
    );
    expect(automationData.listReminderCandidates).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ toIso: "2026-12-17T11:00:00.000Z" }),
    );
  });

  it("does not scan a rule the owner switched off", async () => {
    outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
      status: "ok",
      data: rule(code, { isEnabled: code !== "a2_day_before_reminder" }),
    }));

    const summary = await scan();

    expect(automationData.listReminderCandidates).toHaveBeenCalledTimes(1);
    expect(summary.reminders[0]).toMatchObject({
      ruleCode: "a2_day_before_reminder",
      enabled: false,
      enqueued: 0,
    });
    expect(summary.reminders[1]).toMatchObject({ ruleCode: "a3_final_reminder", enabled: true });
  });

  it("enqueues A2 once with a start-bound dedupe key and the manage link", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] });

    const summary = await scan();

    expect(summary.reminders[0]).toMatchObject({ due: 1, enqueued: 1, duplicates: 0 });
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);

    const input = outboxData.enqueueNotification.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(input).toMatchObject({
      dedupeKey: `a2_day_before_reminder:${APPOINTMENT_ID}:${Math.floor(Date.parse(STARTS_24H) / 1000)}`,
      customerId: CUSTOMER_ID,
      appointmentId: APPOINTMENT_ID,
      channel: "whatsapp",
      recipient: "+919876543210",
      templateId: "template-a2_day_before_reminder",
      scheduledAt: NOW.toISOString(),
    });
    expect(input.payload).toMatchObject({
      startsAt: STARTS_24H,
      staff_name: "Barber A",
      manage_url: "http://localhost:3000/my-bookings",
    });
  });

  it("is idempotent: a repeated scan gets the same key and a duplicate, not a second row", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] })
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] });
    outboxData.enqueueNotification
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: true } })
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: false } });

    const first = await scan();
    const second = await scan();

    expect(first.reminders[0]).toMatchObject({ enqueued: 1, duplicates: 0 });
    expect(second.reminders[0]).toMatchObject({ enqueued: 0, duplicates: 1 });

    const keys = outboxData.enqueueNotification.mock.calls.map(
      (call) => (call[0] as { dedupeKey: string }).dedupeKey,
    );

    expect(keys[0]).toBe(keys[1]);
  });

  it("skips a booking made later than the 24 h window", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({
        status: "ok",
        data: [candidate({ createdAt: "2026-12-17T11:00:00.000Z" })],
      })
      .mockResolvedValueOnce({ status: "ok", data: [] });

    const summary = await scan();

    expect(summary.reminders[0]).toMatchObject({
      due: 1,
      enqueued: 0,
      skippedLateBooking: 1,
    });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("allows a booking made exactly at the window boundary", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({
        status: "ok",
        data: [candidate({ createdAt: "2026-12-17T10:00:00.000Z" })],
      })
      .mockResolvedValueOnce({ status: "ok", data: [] });

    const summary = await scan();

    expect(summary.reminders[0]).toMatchObject({ enqueued: 1, skippedLateBooking: 0 });
  });

  it("enqueues A3 at 2 h with the map link and skips a late booking", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [] })
      .mockResolvedValueOnce({
        status: "ok",
        data: [
          candidate({ startsAt: STARTS_2H }),
          candidate({
            id: "appointment-late",
            startsAt: STARTS_2H,
            createdAt: "2026-12-17T11:00:00.000Z",
          }),
        ],
      });

    const summary = await scan();

    expect(summary.reminders[1]).toMatchObject({
      due: 2,
      enqueued: 1,
      skippedLateBooking: 1,
    });

    const input = outboxData.enqueueNotification.mock.calls[0]?.[0] as {
      dedupeKey: string;
      payload: Record<string, unknown>;
    };

    expect(input.dedupeKey).toBe(
      `a3_final_reminder:${APPOINTMENT_ID}:${Math.floor(Date.parse(STARTS_2H) / 1000)}`,
    );
    expect(input.payload.map_url).toContain("google.com/maps");
  });

  it("skips an appointment whose customer has no mobile", async () => {
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] });
    automationData.listCustomerRecipients.mockResolvedValue({
      status: "ok",
      data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: "" }],
    });

    const summary = await scan();

    expect(summary.reminders[0]).toMatchObject({ skippedNoRecipient: 1, enqueued: 0 });
  });

  it("bounds the batch size", async () => {
    const result = await runDueAutomationScan({ now: NOW, batchSize: 5 });
    expect(result.status).toBe("ok");
    expect(automationData.listReminderCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 5 }),
    );
  });

  it("runs the front-desk and operations scans in the same pass", async () => {
    const summary = await scan();

    expect(operationsScan.scanLateAlerts).toHaveBeenCalledWith({ now: NOW, batchSize: 50 });
    expect(queueScan.scanQueueUpdates).toHaveBeenCalledWith(NOW);
    expect(operationsScan.scanStaffSchedule).toHaveBeenCalledWith({ now: NOW, batchSize: 50 });
    expect(retentionScan.scanRetentionAutomations).toHaveBeenCalledWith({ now: NOW, batchSize: 50 });
    expect(summary).toMatchObject({
      lateAlerts: { customer: { ruleCode: "a7_late_alert" } },
      queueUpdates: { ruleCode: "a9_queue_next" },
      staffSchedule: { ruleCode: "a22_staff_schedule" },
      retention: { thankYou: { ruleCode: "a15_thank_you_review" } },
    });
  });

  it("reports an unavailable scan when the candidates cannot be read", async () => {
    automationData.listReminderCandidates.mockResolvedValue({ status: "error" });

    const result = await runDueAutomationScan({ now: NOW });

    expect(result).toMatchObject({
      status: "error",
      error: { code: "AUTOMATION_UNAVAILABLE", status: 503 },
    });
  });

  it("reports an unavailable scan when the missing-confirmation list cannot be read", async () => {
    automationData.listConfirmedAppointmentsMissingConfirmation.mockResolvedValue({
      status: "error",
    });

    const result = await runDueAutomationScan({ now: NOW });

    expect(result).toMatchObject({
      status: "error",
      error: { code: "AUTOMATION_UNAVAILABLE", status: 503 },
    });
    expect(bookingAutomation.enqueueBookingConfirmation).not.toHaveBeenCalled();
  });
});

describe("queueMissingConfirmedAppointmentMessages (healing sweep)", () => {
  it("queues the missing A1 and the due A2 for a confirmed appointment with no outbox rows", async () => {
    automationData.listConfirmedAppointmentsMissingConfirmation.mockResolvedValue({
      status: "ok",
      data: [candidate()],
    });
    // A2 due (candidate starts exactly 24 h out); A3 not due.
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] });

    const result = await queueMissingConfirmedAppointmentMessages(NOW);

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      throw new Error("expected ok");
    }

    expect(automationData.listConfirmedAppointmentsMissingConfirmation).toHaveBeenCalledWith({
      statuses: ["confirmed", "checked_in"],
      limit: 50,
    });
    expect(bookingAutomation.enqueueBookingConfirmation).toHaveBeenCalledWith({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      now: NOW,
    });
    expect(result.data.confirmations).toEqual({
      scanned: 1,
      enqueued: 1,
      duplicates: 0,
      skipped: 0,
      failed: 0,
    });
    expect(result.data.reminders[0]).toMatchObject({ due: 1, enqueued: 1 });
  });

  it("is idempotent: a repeat sweep reports duplicates, never second rows", async () => {
    automationData.listConfirmedAppointmentsMissingConfirmation.mockResolvedValue({
      status: "ok",
      data: [candidate()],
    });
    bookingAutomation.enqueueBookingConfirmation.mockResolvedValue("duplicate");
    automationData.listReminderCandidates
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] })
      .mockResolvedValueOnce({ status: "ok", data: [candidate()] })
      .mockResolvedValueOnce({ status: "ok", data: [] });
    outboxData.enqueueNotification
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: true } })
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: false } });

    const first = await queueMissingConfirmedAppointmentMessages(NOW);
    const second = await queueMissingConfirmedAppointmentMessages(NOW);

    expect(first.status === "ok" ? first.data.confirmations : null).toMatchObject({
      enqueued: 0,
      duplicates: 1,
    });
    expect(second.status === "ok" ? second.data.confirmations : null).toMatchObject({
      enqueued: 0,
      duplicates: 1,
    });
    expect(second.status === "ok" ? second.data.reminders[0] : null).toMatchObject({
      enqueued: 0,
      duplicates: 1,
    });

    const keys = outboxData.enqueueNotification.mock.calls.map(
      (call) => (call[0] as { dedupeKey: string }).dedupeKey,
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it("never queues anything when no confirmed appointment is missing its A1", async () => {
    // A cancelled/completed/no-show appointment is excluded by the candidate
    // query (statuses above) and by the reminder scan alike: with no
    // candidates there is nothing to enqueue.
    const result = await queueMissingConfirmedAppointmentMessages(NOW);

    expect(result.status).toBe("ok");
    expect(bookingAutomation.enqueueBookingConfirmation).not.toHaveBeenCalled();
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
    expect(result.status === "ok" ? result.data.confirmations.scanned : null).toBe(0);
  });

  it("counts a failed A1 heal without throwing or stopping the reminders", async () => {
    automationData.listConfirmedAppointmentsMissingConfirmation.mockResolvedValue({
      status: "ok",
      data: [candidate()],
    });
    bookingAutomation.enqueueBookingConfirmation.mockResolvedValue("failed");

    const result = await queueMissingConfirmedAppointmentMessages(NOW);

    expect(result.status === "ok" ? result.data.confirmations.failed : null).toBe(1);
    expect(result.status).toBe("ok");
  });
});
