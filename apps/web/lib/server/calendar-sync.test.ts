import { beforeEach, describe, expect, it, vi } from "vitest";

const calendarData = vi.hoisted(() => ({
  findAppointmentCalendarSource: vi.fn(),
  listCalendarEventRows: vi.fn(),
  listCalendarSyncCandidates: vi.fn(),
  removeCalendarEventRow: vi.fn(),
  saveCalendarEventRow: vi.fn(),
}));

vi.mock("@/lib/data/calendar-sync", () => calendarData);

const outboxData = vi.hoisted(() => ({ findAutomationRuleByCode: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outboxData);

vi.mock("./automation-message", () => ({
  shopTimeZone: vi.fn(async () => "Asia/Kolkata"),
}));

import {
  createFakeCalendarIntegration,
  createGoogleCalendarIntegration,
} from "@/lib/integrations/calendar";

import { calendarEventKey, scanCalendarSync, syncAppointmentCalendar } from "./calendar-sync";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const STAFF_2_ID = "d0000000-0000-4000-8000-000000000004";
const STARTS_AT = "2026-12-17T11:00:00.000Z";
const ENDS_AT = "2026-12-17T11:35:00.000Z";

function source(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    staffId: STAFF_ID,
    status: "confirmed",
    startsAt: STARTS_AT,
    blockedUntil: ENDS_AT,
    customerName: "Asha",
    serviceNames: ["Haircut"],
    ...overrides,
  };
}

function eventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-row-1",
    appointmentId: APPOINTMENT_ID,
    staffId: STAFF_ID,
    provider: "fake",
    externalEventId: `fake-cal-${calendarEventKey(APPOINTMENT_ID, STAFF_ID)}`,
    syncedStartsAt: STARTS_AT,
    ...overrides,
  };
}

function rule(overrides: Record<string, unknown> = {}) {
  return {
    id: "rule-a23",
    code: "a23_calendar_sync",
    name: "A23 calendar sync",
    triggerEvent: "appointment.changed",
    channel: null,
    templateId: null,
    timingOffsetMinutes: 0,
    isEnabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: rule() });
  calendarData.findAppointmentCalendarSource.mockResolvedValue({ status: "ok", data: source() });
  calendarData.listCalendarEventRows.mockResolvedValue({ status: "ok", data: [] });
  calendarData.listCalendarSyncCandidates.mockResolvedValue({ status: "ok", data: [] });
  calendarData.saveCalendarEventRow.mockResolvedValue({ status: "ok", data: true });
  calendarData.removeCalendarEventRow.mockResolvedValue({ status: "ok", data: true });
});

describe("syncAppointmentCalendar (A23)", () => {
  it("creates one event and stores its external id", async () => {
    const fake = createFakeCalendarIntegration();

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: fake }),
    ).toBe("synced");
    expect(fake.snapshot()).toHaveLength(1);
    expect(calendarData.saveCalendarEventRow).toHaveBeenCalledWith(
      expect.objectContaining({
        appointmentId: APPOINTMENT_ID,
        staffId: STAFF_ID,
        provider: "fake",
        externalEventId: `fake-cal-${calendarEventKey(APPOINTMENT_ID, STAFF_ID)}`,
        syncedStartsAt: STARTS_AT,
      }),
    );
  });

  it("is idempotent: an already synced start writes nothing new", async () => {
    const fake = createFakeCalendarIntegration();

    calendarData.listCalendarEventRows.mockResolvedValue({ status: "ok", data: [eventRow()] });

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: fake }),
    ).toBe("unchanged");
    expect(fake.snapshot()).toHaveLength(0);
    expect(calendarData.saveCalendarEventRow).not.toHaveBeenCalled();
  });

  it("updates the same event after a reschedule", async () => {
    const fake = createFakeCalendarIntegration();
    const newStart = "2026-12-18T11:00:00.000Z";

    calendarData.listCalendarEventRows.mockResolvedValue({ status: "ok", data: [eventRow()] });
    calendarData.findAppointmentCalendarSource.mockResolvedValue({
      status: "ok",
      data: source({ startsAt: newStart, blockedUntil: "2026-12-18T11:35:00.000Z" }),
    });

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: fake }),
    ).toBe("synced");
    expect(fake.snapshot()).toHaveLength(1);
    expect(fake.snapshot()[0]).toMatchObject({
      eventId: `fake-cal-${calendarEventKey(APPOINTMENT_ID, STAFF_ID)}`,
      updates: 1,
      input: { startsAt: newStart },
    });
  });

  it("deletes the event and its stored id after a cancel", async () => {
    const fake = createFakeCalendarIntegration();
    const id = eventRow().externalEventId;

    await fake.upsertEvent({
      eventKey: calendarEventKey(APPOINTMENT_ID, STAFF_ID),
      appointmentId: APPOINTMENT_ID,
      staffId: STAFF_ID,
      summary: "Haircut - Asha",
      description: "Haircut",
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      timeZone: "Asia/Kolkata",
    });
    calendarData.findAppointmentCalendarSource.mockResolvedValue({
      status: "ok",
      data: source({ status: "cancelled" }),
    });
    calendarData.listCalendarEventRows.mockResolvedValue({
      status: "ok",
      data: [eventRow({ externalEventId: id })],
    });

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: fake }),
    ).toBe("deleted");
    expect(fake.snapshot()).toHaveLength(0);
    expect(calendarData.removeCalendarEventRow).toHaveBeenCalledWith("event-row-1");
  });

  it("removes the old barber's event when the barber changed", async () => {
    const fake = createFakeCalendarIntegration();

    await fake.upsertEvent({
      eventKey: calendarEventKey(APPOINTMENT_ID, STAFF_ID),
      appointmentId: APPOINTMENT_ID,
      staffId: STAFF_ID,
      summary: "Haircut - Asha",
      description: "Haircut",
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      timeZone: "Asia/Kolkata",
    });
    calendarData.findAppointmentCalendarSource.mockResolvedValue({
      status: "ok",
      data: source({ staffId: STAFF_2_ID }),
    });
    calendarData.listCalendarEventRows.mockResolvedValue({ status: "ok", data: [eventRow()] });

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: fake }),
    ).toBe("synced");
    expect(fake.snapshot()).toHaveLength(1);
    expect(fake.snapshot()[0]?.staffId).toBe(STAFF_2_ID);
  });

  it("reports an unconfigured provider instead of marking the appointment synced", async () => {
    const google = createGoogleCalendarIntegration({});

    expect(
      await syncAppointmentCalendar({ appointmentId: APPOINTMENT_ID, now: NOW, integration: google }),
    ).toBe("unavailable");
    expect(calendarData.saveCalendarEventRow).not.toHaveBeenCalled();
  });

  it("skips a hold: it is not a booking yet", async () => {
    calendarData.findAppointmentCalendarSource.mockResolvedValue({
      status: "ok",
      data: source({ status: "held" }),
    });

    expect(
      await syncAppointmentCalendar({
        appointmentId: APPOINTMENT_ID,
        now: NOW,
        integration: createFakeCalendarIntegration(),
      }),
    ).toBe("skipped");
  });
});

describe("scanCalendarSync", () => {
  it("does nothing when the owner switched the rule off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule({ isEnabled: false }),
    });

    const summary = await scanCalendarSync({ now: NOW, integration: createFakeCalendarIntegration() });

    expect(summary).toMatchObject({ enabled: false, due: 0 });
    expect(calendarData.listCalendarSyncCandidates).not.toHaveBeenCalled();
  });

  it("does not read candidates when no adapter is configured", async () => {
    const summary = await scanCalendarSync({
      now: NOW,
      integration: createGoogleCalendarIntegration({}),
    });

    expect(summary).toMatchObject({ enabled: true, configured: false, due: 0 });
    expect(calendarData.listCalendarSyncCandidates).not.toHaveBeenCalled();
  });

  it("reconciles each candidate and counts the outcomes", async () => {
    const fake = createFakeCalendarIntegration();

    calendarData.listCalendarSyncCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { appointmentId: APPOINTMENT_ID, kind: "upsert" },
        { appointmentId: "d0000000-0000-4000-8000-000000000072", kind: "upsert" },
      ],
    });
    calendarData.findAppointmentCalendarSource
      .mockResolvedValueOnce({ status: "ok", data: source() })
      .mockResolvedValueOnce({ status: "ok", data: null });

    const summary = await scanCalendarSync({ now: NOW, integration: fake });

    expect(summary).toMatchObject({
      enabled: true,
      configured: true,
      due: 2,
      synced: 1,
      skipped: 1,
    });
    expect(calendarData.listCalendarSyncCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ nowIso: NOW.toISOString(), limit: 25 }),
    );
  });
});
