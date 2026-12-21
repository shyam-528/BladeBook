import { beforeEach, describe, expect, it, vi } from "vitest";

const automationData = vi.hoisted(() => ({
  listAppointmentsInRange: vi.fn(),
  listCustomerRecipients: vi.fn(),
  listDeskContacts: vi.fn(),
  listReminderCandidates: vi.fn(),
  listStaffContacts: vi.fn(),
}));

vi.mock("@/lib/data/automation", () => automationData);

const outboxData = vi.hoisted(() => ({ findAutomationRuleByCode: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outboxData);

const bookingData = vi.hoisted(() => ({
  getBookingSettings: vi.fn(),
  listWorkingHours: vi.fn(),
  listHolidays: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const customerData = vi.hoisted(() => ({
  listAppointmentServiceLines: vi.fn(),
  listStaffDisplayNames: vi.fn(),
}));

vi.mock("@/lib/data/customer", () => customerData);

const operations = vi.hoisted(() => ({
  enqueueLateAlert: vi.fn(),
  enqueueLateDeskAlerts: vi.fn(),
  enqueueStaffSchedule: vi.fn(),
}));

vi.mock("@/lib/server/operations-automation", () => operations);

import { scanLateAlerts, scanStaffSchedule, shopOpeningTime } from "./operations-scan";

const NOW = new Date("2026-12-17T10:10:00.000Z");
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const OWNER_ID = "d0000000-0000-4000-8000-000000000001";
const STARTS_AT = "2026-12-17T10:00:00.000Z";

/** Monday 06:30 in Asia/Kolkata: exactly 30 minutes before the 07:00 opening. */
const MONDAY_0630 = new Date("2026-12-21T01:00:00.000Z");

function rule(code: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `rule-${code}`,
    code,
    name: code,
    triggerEvent: "automation",
    channel: "whatsapp",
    templateId: `template-${code}`,
    timingOffsetMinutes: code.startsWith("a7") ? 10 : code === "a22_staff_schedule" ? -30 : 0,
    isEnabled: true,
    ...overrides,
  };
}

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    staffId: STAFF_ID,
    status: "confirmed",
    startsAt: STARTS_AT,
    createdAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
    status: "ok",
    data: rule(code),
  }));
  automationData.listReminderCandidates.mockResolvedValue({ status: "ok", data: [candidate()] });
  automationData.listCustomerRecipients.mockResolvedValue({
    status: "ok",
    data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: "+919876543210" }],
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
  automationData.listStaffContacts.mockResolvedValue({ status: "ok", data: [] });
  customerData.listStaffDisplayNames.mockResolvedValue({
    status: "ok",
    data: { [STAFF_ID]: "Barber A" },
  });
  customerData.listAppointmentServiceLines.mockResolvedValue({ status: "ok", data: [] });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.listWorkingHours.mockResolvedValue({
    status: "ok",
    data: [{ staffId: null, weekday: 1, opensAt: "07:00", closesAt: "20:00" }],
  });
  bookingData.listHolidays.mockResolvedValue({ status: "ok", data: [] });
  operations.enqueueLateAlert.mockResolvedValue("enqueued");
  operations.enqueueLateDeskAlerts.mockResolvedValue(["enqueued"]);
  operations.enqueueStaffSchedule.mockResolvedValue("enqueued");
});

describe("scanLateAlerts (A7)", () => {
  it("fires at start + 10 minutes for the customer and the desk", async () => {
    const summary = await scanLateAlerts({ now: NOW });

    // 10:10 now, 10 minutes of grace: appointments starting at or before 10:00,
    // one hour of lookback for downtime.
    expect(automationData.listReminderCandidates).toHaveBeenCalledWith({
      statuses: ["confirmed"],
      fromIso: "2026-12-17T09:00:00.000Z",
      toIso: "2026-12-17T10:00:00.000Z",
      limit: 50,
    });
    expect(operations.enqueueLateAlert).toHaveBeenCalledWith({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      startsAt: STARTS_AT,
      staffName: "Barber A",
      minutesLate: 10,
      now: NOW,
    });
    expect(operations.enqueueLateDeskAlerts).toHaveBeenCalledWith(
      expect.objectContaining({
        appointmentId: APPOINTMENT_ID,
        customerName: "Asha",
        staffName: "Barber A",
        minutesLate: 10,
        contacts: expect.arrayContaining([expect.objectContaining({ id: OWNER_ID })]),
      }),
    );
    expect(summary.customer).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
    expect(summary.desk).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("is exactly once per appointment: the second pass is a duplicate", async () => {
    operations.enqueueLateAlert
      .mockResolvedValueOnce("enqueued")
      .mockResolvedValueOnce("duplicate");
    operations.enqueueLateDeskAlerts
      .mockResolvedValueOnce(["enqueued"])
      .mockResolvedValueOnce(["duplicate"]);

    const first = await scanLateAlerts({ now: NOW });
    const second = await scanLateAlerts({ now: NOW });

    expect(first.customer.enqueued).toBe(1);
    expect(second.customer).toMatchObject({ enqueued: 0, duplicates: 1 });
    expect(second.desk).toMatchObject({ enqueued: 0, duplicates: 1 });

    const calls = operations.enqueueLateAlert.mock.calls.map((call) => call[0]);

    expect(calls[0]).toEqual(calls[1]);
  });

  it("does not fire for a checked-in appointment", async () => {
    // The candidate query only ever selects `confirmed`; a checked-in row is
    // excluded by the status filter, so the scan sees nothing.
    automationData.listReminderCandidates.mockResolvedValue({ status: "ok", data: [] });

    const summary = await scanLateAlerts({ now: NOW });

    expect(automationData.listReminderCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ["confirmed"] }),
    );
    expect(operations.enqueueLateAlert).not.toHaveBeenCalled();
    expect(operations.enqueueLateDeskAlerts).not.toHaveBeenCalled();
    expect(summary.customer.due).toBe(0);
  });

  it("does nothing when both rules are off", async () => {
    outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
      status: "ok",
      data: rule(code, { isEnabled: false }),
    }));

    const summary = await scanLateAlerts({ now: NOW });

    expect(summary.customer.enabled).toBe(false);
    expect(summary.desk.enabled).toBe(false);
    expect(operations.enqueueLateAlert).not.toHaveBeenCalled();
  });
});

describe("scanStaffSchedule (A22)", () => {
  const APPOINTMENT = {
    id: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    staffId: STAFF_ID,
    status: "confirmed",
    startsAt: "2026-12-21T04:30:00.000Z",
  };

  beforeEach(() => {
    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [APPOINTMENT],
    });
    automationData.listStaffContacts.mockResolvedValue({
      status: "ok",
      data: [{ id: STAFF_ID, displayName: "Barber A", mobile: "+919100000003", email: null }],
    });
    customerData.listAppointmentServiceLines.mockResolvedValue({
      status: "ok",
      data: [
        {
          appointmentId: APPOINTMENT_ID,
          serviceName: "Haircut",
          pricePaise: 20000,
          durationMinutes: 30,
          quantity: 1,
        },
      ],
    });
  });

  it("fires 30 minutes before opening with each barber's day", async () => {
    const summary = await scanStaffSchedule({ now: MONDAY_0630 });

    expect(automationData.listAppointmentsInRange).toHaveBeenCalledWith({
      fromIso: "2026-12-20T18:30:00.000Z",
      toIso: "2026-12-21T18:30:00.000Z",
      statuses: ["confirmed", "checked_in", "in_service"],
      limit: 50,
    });
    expect(operations.enqueueStaffSchedule).toHaveBeenCalledTimes(1);
    expect(operations.enqueueStaffSchedule).toHaveBeenCalledWith({
      staff: { id: STAFF_ID, displayName: "Barber A", mobile: "+919100000003", email: null },
      dateKey: "2026-12-21",
      dateLabel: "Mon 21 Dec",
      appointments: [
        {
          startsAt: APPOINTMENT.startsAt,
          customerName: "Asha",
          services: "Haircut",
          status: "confirmed",
        },
      ],
      now: MONDAY_0630,
    });
    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("fires with the PostgREST time shape (HH:MM:SS) from working_hours", async () => {
    // PostgREST serialises a `time` column as "07:00:00"; the SQL seeds write
    // "07:00". Both are the same opening time and must trigger the same scan.
    bookingData.listWorkingHours.mockResolvedValue({
      status: "ok",
      data: [{ staffId: null, weekday: 1, opensAt: "07:00:00", closesAt: "20:00:00" }],
    });

    const summary = await scanStaffSchedule({ now: MONDAY_0630 });

    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1, failed: 0 });
    expect(operations.enqueueStaffSchedule).toHaveBeenCalledTimes(1);
  });

  it("is once per staff per day: a repeated pass is a duplicate", async () => {
    operations.enqueueStaffSchedule
      .mockResolvedValueOnce("enqueued")
      .mockResolvedValueOnce("duplicate");

    const first = await scanStaffSchedule({ now: MONDAY_0630 });
    const second = await scanStaffSchedule({ now: MONDAY_0630 });

    expect(first.enqueued).toBe(1);
    expect(second).toMatchObject({ enqueued: 0, duplicates: 1 });
    const calls = operations.enqueueStaffSchedule.mock.calls.map((call) => call[0]);

    expect(calls[0]).toEqual(calls[1]);
  });

  it("does not fire before the 30-minute window", async () => {
    const summary = await scanStaffSchedule({
      now: new Date("2026-12-21T00:59:00.000Z"),
    });

    expect(operations.enqueueStaffSchedule).not.toHaveBeenCalled();
    expect(summary.due).toBe(0);
  });

  it("fires in the catch-up window after opening (opening + 1h)", async () => {
    // Opening is 07:00 IST = 01:30Z; 02:30Z is 08:00 IST, inside the bounded
    // catch-up (opening + 2h) that covers scheduler downtime at the trigger.
    const summary = await scanStaffSchedule({ now: new Date("2026-12-21T02:30:00.000Z") });

    expect(operations.enqueueStaffSchedule).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("fires at exactly opening time (the catch-up includes the old boundary)", async () => {
    await scanStaffSchedule({ now: new Date("2026-12-21T01:30:00.000Z") });

    expect(operations.enqueueStaffSchedule).toHaveBeenCalledTimes(1);
  });

  it("is still exactly once when the catch-up pass follows a pre-opening pass", async () => {
    operations.enqueueStaffSchedule
      .mockResolvedValueOnce("enqueued")
      .mockResolvedValueOnce("duplicate");

    const first = await scanStaffSchedule({ now: MONDAY_0630 });
    const second = await scanStaffSchedule({ now: new Date("2026-12-21T02:00:00.000Z") });

    expect(first.enqueued).toBe(1);
    expect(second).toMatchObject({ enqueued: 0, duplicates: 1 });
    // Same staff and shop-local day at both instants: the dedupe key
    // (a22_staff_schedule:<staff>:<date>) is what guarantees exactly once.
    const calls = operations.enqueueStaffSchedule.mock.calls.map(
      (call) => (call[0] as { staff: { id: string }; dateKey: string }).staff.id,
    );
    const dateKeys = operations.enqueueStaffSchedule.mock.calls.map(
      (call) => (call[0] as { dateKey: string }).dateKey,
    );

    expect(calls).toEqual([STAFF_ID, STAFF_ID]);
    expect(dateKeys).toEqual(["2026-12-21", "2026-12-21"]);
  });

  it("does not fire at or after the end of the catch-up window", async () => {
    // Window ends at opening + 2h = 03:30Z (09:00 IST); the end is exclusive.
    const atEnd = await scanStaffSchedule({ now: new Date("2026-12-21T03:30:00.000Z") });
    const afterEnd = await scanStaffSchedule({ now: new Date("2026-12-21T04:00:00.000Z") });

    expect(operations.enqueueStaffSchedule).not.toHaveBeenCalled();
    expect(atEnd.due).toBe(0);
    expect(afterEnd.due).toBe(0);
  });

  it("sends nothing on a closed day", async () => {
    bookingData.listHolidays.mockResolvedValue({
      status: "ok",
      data: [{ date: "2026-12-21", isClosed: true, opensAt: null, closesAt: null }],
    });

    await scanStaffSchedule({ now: MONDAY_0630 });

    expect(operations.enqueueStaffSchedule).not.toHaveBeenCalled();
  });

  it("sends one message per barber with appointments", async () => {
    const OTHER_STAFF = "d0000000-0000-4000-8000-000000000004";

    automationData.listAppointmentsInRange.mockResolvedValue({
      status: "ok",
      data: [APPOINTMENT, { ...APPOINTMENT, id: "appointment-2", staffId: OTHER_STAFF }],
    });
    automationData.listStaffContacts.mockResolvedValue({
      status: "ok",
      data: [
        { id: STAFF_ID, displayName: "Barber A", mobile: "+919100000003", email: null },
        { id: OTHER_STAFF, displayName: "Barber B", mobile: null, email: "b@example.test" },
      ],
    });

    const summary = await scanStaffSchedule({ now: MONDAY_0630 });

    expect(summary.due).toBe(2);
    expect(operations.enqueueStaffSchedule).toHaveBeenCalledTimes(2);
    const staffIds = operations.enqueueStaffSchedule.mock.calls.map(
      (call) => (call[0] as { staff: { id: string } }).staff.id,
    );

    expect(staffIds).toEqual([STAFF_ID, OTHER_STAFF]);
  });
});

describe("shopOpeningTime", () => {
  it("prefers the shop-wide row and the holiday override", () => {
    const workingHours = [
      { staffId: null, weekday: 1, opensAt: "07:00" },
      { staffId: "staff-1", weekday: 1, opensAt: "09:00" },
    ];

    expect(shopOpeningTime({ dateKey: "2026-12-21", weekday: 1, workingHours, holidays: [] })).toBe(
      "07:00",
    );
    expect(
      shopOpeningTime({
        dateKey: "2026-12-21",
        weekday: 1,
        workingHours,
        holidays: [{ date: "2026-12-21", isClosed: true, opensAt: null }],
      }),
    ).toBeNull();
    expect(
      shopOpeningTime({
        dateKey: "2026-12-21",
        weekday: 1,
        workingHours,
        holidays: [{ date: "2026-12-21", isClosed: false, opensAt: "10:00" }],
      }),
    ).toBe("10:00");
  });

  it("orders by the parsed wall time across HH:MM and HH:MM:SS", () => {
    expect(
      shopOpeningTime({
        dateKey: "2026-12-21",
        weekday: 1,
        workingHours: [
          { staffId: null, weekday: 1, opensAt: "10:00:00" },
          { staffId: null, weekday: 1, opensAt: "9:30" },
        ],
        holidays: [],
      }),
    ).toBe("9:30");
  });
});
