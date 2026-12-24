import { beforeEach, describe, expect, it, vi } from "vitest";

const automationData = vi.hoisted(() => ({ listDeskContacts: vi.fn() }));

vi.mock("@/lib/data/automation", () => automationData);

const bookingData = vi.hoisted(() => ({
  getBookingSettings: vi.fn(),
  listWorkingHours: vi.fn(),
  listHolidays: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const operationsData = vi.hoisted(() => ({
  developerAlertRecipient: vi.fn(),
  listActiveProducts: vi.fn(),
  listOpenReorderAlerts: vi.fn(),
  loadOperationsWindow: vi.fn(),
  markReorderAlertNotified: vi.fn(),
  openReorderAlert: vi.fn(),
  readOperationSettingValues: vi.fn(),
  resolveReorderAlert: vi.fn(),
}));

vi.mock("@/lib/data/operations", () => operationsData);

const healthData = vi.hoisted(() => ({ loadSystemHealthForScan: vi.fn() }));

vi.mock("@/lib/data/system-health", () => healthData);

const calendarSync = vi.hoisted(() => ({ scanCalendarSync: vi.fn() }));

vi.mock("./calendar-sync", () => calendarSync);

const automationMessage = vi.hoisted(() => ({
  recordAutomationEnqueueFailure: vi.fn(),
  resolveRuleMessage: vi.fn(),
}));

vi.mock("./automation-message", () => automationMessage);

import {
  scanDailyCashUp,
  scanLowStock,
  scanOperationsAutomations,
  scanSystemWatch,
  scanWeeklyReport,
} from "./operations-reports";

const NOW = new Date("2026-12-17T15:30:00.000Z"); // 21:00 IST, closing
const MONDAY = new Date("2026-12-21T03:30:00.000Z"); // Monday 09:00 IST
const OWNER_ID = "d0000000-0000-4000-8000-000000000001";
const RECEPTION_ID = "d0000000-0000-4000-8000-000000000002";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const PRODUCT_ID = "d0000000-0000-4000-8000-000000000081";
const ALERT_ID = "d0000000-0000-4000-8000-000000000091";
const ALERT_2_ID = "d0000000-0000-4000-8000-000000000092";

function rule(code: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `rule-${code}`,
    code,
    name: code,
    triggerEvent: "automation",
    channel: "whatsapp",
    templateId: `template-${code}`,
    timingOffsetMinutes: 0,
    isEnabled: true,
    ...overrides,
  };
}

function ownerContact() {
  return {
    id: OWNER_ID,
    displayName: "Owner",
    mobile: "+919100000001",
    email: null,
    roleCode: "owner",
  };
}

function windowRows(overrides: Record<string, unknown> = {}) {
  return {
    payments: [],
    refunds: [],
    appointments: [],
    staff: [{ id: STAFF_ID, displayName: "Ravi" }],
    customers: [{ id: CUSTOMER_ID, fullName: "Asha" }],
    ...overrides,
  };
}

function enqueuedInputs() {
  return outboxData.enqueueNotification.mock.calls.map(
    (call) => call[0] as { dedupeKey: string; payload: Record<string, unknown>; channel: string },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata", freeCancelHours: 2 },
  });
  bookingData.listWorkingHours.mockResolvedValue({
    status: "ok",
    data: [{ staffId: null, weekday: 4, opensAt: "09:00", closesAt: "21:00" }],
  });
  bookingData.listHolidays.mockResolvedValue({ status: "ok", data: [] });
  automationData.listDeskContacts.mockResolvedValue({
    status: "ok",
    data: [
      ownerContact(),
      {
        id: RECEPTION_ID,
        displayName: "Reception",
        mobile: "+919100000002",
        email: null,
        roleCode: "receptionist",
      },
    ],
  });
  outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
    status: "ok",
    data: rule(code),
  }));
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  operationsData.readOperationSettingValues.mockResolvedValue({
    status: "ok",
    data: new Map<string, unknown>(),
  });
  operationsData.loadOperationsWindow.mockResolvedValue({
    status: "ok",
    data: windowRows(),
  });
  operationsData.listActiveProducts.mockResolvedValue({ status: "ok", data: [] });
  operationsData.listOpenReorderAlerts.mockResolvedValue({ status: "ok", data: [] });
  operationsData.openReorderAlert.mockResolvedValue({
    status: "ok",
    data: {
      id: ALERT_ID,
      productId: PRODUCT_ID,
      reorderLevel: 5,
      stockQuantity: 2,
      openedAt: NOW.toISOString(),
      notifiedAt: null,
    },
  });
  operationsData.markReorderAlertNotified.mockResolvedValue({ status: "ok", data: true });
  operationsData.resolveReorderAlert.mockResolvedValue({ status: "ok", data: true });
  operationsData.developerAlertRecipient.mockReturnValue("");
  healthData.loadSystemHealthForScan.mockResolvedValue({
    status: "ok",
    data: { outbox: [], webhooks: [] },
  });
  automationMessage.resolveRuleMessage.mockResolvedValue({
    status: "ok",
    data: { templateId: "template-1", channel: "whatsapp" },
  });
  automationMessage.recordAutomationEnqueueFailure.mockResolvedValue(undefined);
  calendarSync.scanCalendarSync.mockResolvedValue({
    ruleCode: "a23_calendar_sync",
    enabled: true,
    configured: true,
    due: 0,
    synced: 0,
    deleted: 0,
    unchanged: 0,
    skipped: 0,
    unavailable: 0,
    failed: 0,
  });
});

// ---------------------------------------------------------------------------
// A14
// ---------------------------------------------------------------------------

describe("scanDailyCashUp (A14)", () => {
  it("queues one owner cash-up at closing with method, barber and unpaid totals", async () => {
    operationsData.loadOperationsWindow.mockResolvedValue({
      status: "ok",
      data: windowRows({
        payments: [
          {
            id: "pay-1",
            appointmentId: null,
            amountPaise: 50000,
            status: "captured",
            method: "cash",
            capturedAt: NOW.toISOString(),
            createdAt: NOW.toISOString(),
          },
        ],
        appointments: [
          {
            id: APPOINTMENT_ID,
            customerId: CUSTOMER_ID,
            staffId: STAFF_ID,
            status: "completed",
            startsAt: "2026-12-17T11:00:00.000Z",
            cancelledAt: null,
            pricePaise: 20000,
            durationMinutes: 30,
          },
        ],
      }),
    });

    const summary = await scanDailyCashUp({ now: NOW });

    expect(summary).toMatchObject({ ruleCode: "a14_daily_cash_up", enabled: true, due: 1, enqueued: 1 });
    const [input] = enqueuedInputs();

    expect(input?.dedupeKey).toBe(`a14_daily_cash_up:2026-12-17:${OWNER_ID}`);
    expect(input?.payload).toMatchObject({
      cash_total: "₹500",
      upi_total: "₹0",
      card_total: "₹0",
      net_total: "₹500",
      barber_lines: "No appointment: ₹500",
    });
    expect(String(input?.payload.unpaid_lines)).toContain("₹200 due");
    // The receptionist is not the owner: one message only.
    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);
  });

  it("does nothing before closing", async () => {
    const summary = await scanDailyCashUp({
      now: new Date("2026-12-17T15:29:00.000Z"), // 20:59 IST
    });

    expect(summary).toMatchObject({ enabled: true, due: 0, enqueued: 0 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
    expect(operationsData.loadOperationsWindow).not.toHaveBeenCalled();
  });

  it("does nothing when the owner switched the rule off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule("a14_daily_cash_up", { isEnabled: false }),
    });

    const summary = await scanDailyCashUp({ now: NOW });

    expect(summary).toMatchObject({ enabled: false, due: 0 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("dedupes a repeated pass for the same day", async () => {
    outboxData.enqueueNotification
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: true } })
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: false } });

    const first = await scanDailyCashUp({ now: NOW });
    const second = await scanDailyCashUp({ now: NOW });

    expect(first.enqueued).toBe(1);
    expect(second).toMatchObject({ enqueued: 0, duplicates: 1 });
    expect(enqueuedInputs()[0]?.dedupeKey).toBe(enqueuedInputs()[1]?.dedupeKey);
  });
});

// ---------------------------------------------------------------------------
// A25
// ---------------------------------------------------------------------------

describe("scanWeeklyReport (A25)", () => {
  function mondayRows() {
    return windowRows({
      payments: [
        {
          id: "pay-1",
          appointmentId: null,
          amountPaise: 100000,
          status: "captured",
          method: "upi",
          capturedAt: "2026-12-16T10:00:00.000Z",
          createdAt: "2026-12-16T10:00:00.000Z",
        },
      ],
      appointments: [
        {
          id: "a-1",
          customerId: CUSTOMER_ID,
          staffId: STAFF_ID,
          status: "completed",
          startsAt: "2026-12-15T04:30:00.000Z", // 10 AM IST
          cancelledAt: null,
          pricePaise: 50000,
          durationMinutes: 30,
        },
        {
          id: "a-2",
          customerId: CUSTOMER_ID,
          staffId: STAFF_ID,
          status: "completed",
          startsAt: "2026-12-16T04:30:00.000Z", // 10 AM IST

          cancelledAt: null,
          pricePaise: 50000,
          durationMinutes: 30,
        },
        {
          id: "a-3",
          customerId: "d0000000-0000-4000-8000-000000000012",
          staffId: STAFF_ID,
          status: "no_show",
          startsAt: "2026-12-17T10:00:00.000Z",
          cancelledAt: null,
          pricePaise: 50000,
          durationMinutes: 30,
        },
      ],
    });
  }

  it("queues the previous ISO week's report on Monday morning", async () => {
    operationsData.loadOperationsWindow.mockResolvedValue({ status: "ok", data: mondayRows() });

    const summary = await scanWeeklyReport({ now: MONDAY });

    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
    const [input] = enqueuedInputs();

    expect(input?.dedupeKey).toBe(`a25_weekly_report:2026-W51:${OWNER_ID}`);
    expect(input?.payload).toMatchObject({
      revenue_total: "₹1,000",
      bookings_count: "3",
      no_show_count: "1",
      repeat_rate: "100%",
    });
    expect(String(input?.payload.busy_hours)).toContain("10 AM (2)");
  });

  it("does not fire on another day or before the configured time", async () => {
    expect((await scanWeeklyReport({ now: NOW })).due).toBe(0); // Thursday
    expect(
      (await scanWeeklyReport({ now: new Date("2026-12-21T03:29:00.000Z") })).due,
    ).toBe(0); // Monday 08:59 IST
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("follows the owner-configured report time", async () => {
    operationsData.readOperationSettingValues.mockResolvedValue({
      status: "ok",
      data: new Map([["weekly_report_time", "10:00"]]),
    });

    expect((await scanWeeklyReport({ now: MONDAY })).due).toBe(0);
    expect(
      (await scanWeeklyReport({ now: new Date("2026-12-21T04:30:00.000Z") })).due,
    ).toBe(1); // 10:00 IST
  });

  it("dedupes a repeated pass for the same week", async () => {
    outboxData.enqueueNotification
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: true } })
      .mockResolvedValueOnce({ status: "ok", data: { id: "outbox-1", inserted: false } });

    await scanWeeklyReport({ now: MONDAY });
    const second = await scanWeeklyReport({ now: MONDAY });

    expect(second).toMatchObject({ enqueued: 0, duplicates: 1 });
  });
});

// ---------------------------------------------------------------------------
// A24
// ---------------------------------------------------------------------------

describe("scanLowStock (A24)", () => {
  const LOW_PRODUCT = {
    id: PRODUCT_ID,
    sku: "OIL-1",
    name: "Beard oil",
    stockQuantity: 2,
    reorderLevel: 5,
  };

  it("checks low stock after the first 100 products", async () => {
    const stocked = Array.from({ length: 100 }, (_, i) => ({
      ...LOW_PRODUCT,
      id: String(i),
      stockQuantity: 5,
    }));
    operationsData.listActiveProducts.mockResolvedValue({
      status: "ok",
      data: [...stocked, LOW_PRODUCT],
    });
    expect(await scanLowStock({ now: NOW })).toMatchObject({ due: 1, enqueued: 1 });
  });

  it("opens one reorder alert and queues one owner alert", async () => {
    operationsData.listActiveProducts.mockResolvedValue({ status: "ok", data: [LOW_PRODUCT] });

    const summary = await scanLowStock({ now: NOW });

    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
    expect(operationsData.openReorderAlert).toHaveBeenCalledWith(
      expect.objectContaining({ productId: PRODUCT_ID, reorderLevel: 5, stockQuantity: 2 }),
    );
    expect(enqueuedInputs()[0]).toMatchObject({
      dedupeKey: `a24_low_stock:${PRODUCT_ID}:${ALERT_ID}:${OWNER_ID}`,
      payload: {
        product_name: "Beard oil",
        sku: "OIL-1",
        stock_quantity: "2",
        reorder_level: "5",
      },
    });
    expect(operationsData.markReorderAlertNotified).toHaveBeenCalledWith({
      id: ALERT_ID,
      nowIso: NOW.toISOString(),
    });
  });

  it("does not alert again while the same alert is open", async () => {
    operationsData.listActiveProducts.mockResolvedValue({ status: "ok", data: [LOW_PRODUCT] });
    operationsData.listOpenReorderAlerts.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: ALERT_ID,
          productId: PRODUCT_ID,
          reorderLevel: 5,
          stockQuantity: 2,
          openedAt: NOW.toISOString(),
          notifiedAt: NOW.toISOString(),
        },
      ],
    });

    const summary = await scanLowStock({ now: NOW });

    expect(summary).toMatchObject({ due: 1, enqueued: 0, skipped: 1 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("resolves the alert after a restock, so the next drop alerts again", async () => {
    operationsData.listActiveProducts.mockResolvedValue({
      status: "ok",
      data: [{ ...LOW_PRODUCT, stockQuantity: 10 }],
    });
    operationsData.listOpenReorderAlerts.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: ALERT_ID,
          productId: PRODUCT_ID,
          reorderLevel: 5,
          stockQuantity: 2,
          openedAt: NOW.toISOString(),
          notifiedAt: NOW.toISOString(),
        },
      ],
    });

    await scanLowStock({ now: NOW });

    expect(operationsData.resolveReorderAlert).toHaveBeenCalledWith({
      id: ALERT_ID,
      nowIso: NOW.toISOString(),
      reason: "restocked",
    });

    // The next drop opens a new episode with a new alert id, so a new key.
    operationsData.listActiveProducts.mockResolvedValue({ status: "ok", data: [LOW_PRODUCT] });
    operationsData.listOpenReorderAlerts.mockResolvedValue({ status: "ok", data: [] });
    operationsData.openReorderAlert.mockResolvedValue({
      status: "ok",
      data: {
        id: ALERT_2_ID,
        productId: PRODUCT_ID,
        reorderLevel: 5,
        stockQuantity: 2,
        openedAt: NOW.toISOString(),
        notifiedAt: null,
      },
    });
    await scanLowStock({ now: NOW });

    expect(enqueuedInputs().at(-1)?.dedupeKey).toBe(
      `a24_low_stock:${PRODUCT_ID}:${ALERT_2_ID}:${OWNER_ID}`,
    );
  });

  it("does nothing when the rule is off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule("a24_low_stock", { isEnabled: false }),
    });

    expect(await scanLowStock({ now: NOW })).toMatchObject({ enabled: false, due: 0 });
    expect(operationsData.listActiveProducts).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// A26
// ---------------------------------------------------------------------------

describe("scanSystemWatch (A26)", () => {
  function healthWithFailures() {
    return {
      status: "ok" as const,
      data: {
        outbox: [
          {
            id: "o-1",
            dedupeKey: "a25_weekly_report:none:2026-W51",
            lastError: "channel_unavailable: no adapter",
            failedAt: "2026-12-17T10:15:00.000Z",
          },
          {
            id: "o-2",
            dedupeKey: "a25_weekly_report:none:2026-W51",
            lastError: "channel_unavailable: no adapter",
            failedAt: "2026-12-17T10:45:00.000Z",
          },
          {
            id: "o-3",
            dedupeKey: "a26_system_watch:outbox:boom:1:developer",
            lastError: "boom",
            failedAt: "2026-12-17T10:50:00.000Z",
          },
        ],
        webhooks: [
          {
            id: "w-1",
            provider: "razorpay",
            eventType: "payment.captured",
            error: "signature mismatch",
            receivedAt: "2026-12-17T10:20:00.000Z",
          },
        ],
      },
    };
  }

  it("queues one alert per failure signature and hour, excluding its own rows", async () => {
    healthData.loadSystemHealthForScan.mockResolvedValue(healthWithFailures());
    operationsData.developerAlertRecipient.mockReturnValue("dev@example.test");

    const summary = await scanSystemWatch({ now: new Date("2026-12-17T12:00:00.000Z") });

    expect(summary).toMatchObject({
      enabled: true,
      developerAlertConfigured: true,
      outboxFailures: 2,
      webhookFailures: 1,
      due: 2,
      enqueued: 2,
      backupChecks: "not_implemented",
    });

    const keys = enqueuedInputs().map((input) => input.dedupeKey);

    expect(keys).toEqual([
      `a26_system_watch:outbox:channel_unavailable:${Math.floor(Date.parse("2026-12-17T10:15:00.000Z") / 3_600_000)}:developer`,
      `a26_system_watch:webhook:signature_mismatch:${Math.floor(Date.parse("2026-12-17T10:20:00.000Z") / 3_600_000)}:developer`,
    ]);
    expect(enqueuedInputs()[0]).toMatchObject({
      channel: "email",
      payload: { failure_kind: "Outbox message", failure_count: "2" },
    });
  });

  it("reports a missing developer recipient instead of guessing one", async () => {
    healthData.loadSystemHealthForScan.mockResolvedValue(healthWithFailures());

    const summary = await scanSystemWatch({ now: new Date("2026-12-17T12:00:00.000Z") });

    expect(summary).toMatchObject({ developerAlertConfigured: false, due: 2, skipped: 2 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("dedupes a repeated pass for the same failure bucket", async () => {
    healthData.loadSystemHealthForScan.mockResolvedValue(healthWithFailures());
    operationsData.developerAlertRecipient.mockReturnValue("dev@example.test");
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    const summary = await scanSystemWatch({ now: new Date("2026-12-17T12:00:00.000Z") });

    expect(summary).toMatchObject({ due: 2, enqueued: 0, duplicates: 2 });
  });

  it("does nothing when the rule is off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule("a26_system_watch", { isEnabled: false }),
    });

    expect(await scanSystemWatch({ now: NOW })).toMatchObject({ enabled: false, due: 0 });
    expect(healthData.loadSystemHealthForScan).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

describe("scanOperationsAutomations", () => {
  it("runs every section and degrades one failure without stopping the others", async () => {
    operationsData.listActiveProducts.mockRejectedValue(new Error("boom"));

    const summary = await scanOperationsAutomations({ now: NOW });

    expect(Object.keys(summary).sort()).toEqual([
      "calendarSync",
      "cashUp",
      "lowStock",
      "systemWatch",
      "weeklyReport",
    ]);
    expect(summary.lowStock.failed).toBe(1);
    expect(summary.calendarSync.ruleCode).toBe("a23_calendar_sync");
    expect(calendarSync.scanCalendarSync).toHaveBeenCalledWith({ now: NOW, batchSize: undefined });
  });
});
