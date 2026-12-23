import { describe, expect, it } from "vitest";

import {
  createFakeCalendarIntegration,
  createGoogleCalendarIntegration,
  GOOGLE_CALENDAR_ENV,
  selectCalendarIntegration,
  validateCalendarEvent,
  type CalendarEventInput,
} from "./calendar";

const EVENT: CalendarEventInput = {
  eventKey: "appointment-1:staff-1",
  appointmentId: "appointment-1",
  staffId: "staff-1",
  summary: "Haircut - Asha",
  description: "Haircut + beard trim. Booking reference appointment-1.",
  location: "HoneyGlow",
  startsAt: "2026-12-17T10:00:00.000Z",
  endsAt: "2026-12-17T10:35:00.000Z",
  timeZone: "Asia/Kolkata",
};

describe("validateCalendarEvent", () => {
  it("accepts a real event", () => {
    expect(validateCalendarEvent(EVENT)).toBeNull();
  });

  it("rejects a missing identity or an impossible range", () => {
    expect(validateCalendarEvent({ ...EVENT, eventKey: " " })).not.toBeNull();
    expect(validateCalendarEvent({ ...EVENT, staffId: "" })).not.toBeNull();
    expect(validateCalendarEvent({ ...EVENT, endsAt: EVENT.startsAt })).not.toBeNull();
    expect(validateCalendarEvent({ ...EVENT, startsAt: "not-a-date" })).not.toBeNull();
  });
});

describe("createFakeCalendarIntegration", () => {
  it("creates once and updates on a repeated event key", async () => {
    const fake = createFakeCalendarIntegration();

    const first = await fake.upsertEvent(EVENT);
    const second = await fake.upsertEvent({ ...EVENT, startsAt: "2026-12-17T11:00:00.000Z", endsAt: "2026-12-17T11:35:00.000Z" });

    expect(first).toEqual({ status: "synced", externalEventId: `fake-cal-${EVENT.eventKey}` });
    expect(second).toEqual(first);
    expect(fake.snapshot()).toHaveLength(1);
    expect(fake.snapshot()[0]).toMatchObject({
      eventKey: EVENT.eventKey,
      updates: 2,
      input: { startsAt: "2026-12-17T11:00:00.000Z" },
    });
  });

  it("keeps different barbers' events apart", async () => {
    const fake = createFakeCalendarIntegration();

    await fake.upsertEvent(EVENT);
    await fake.upsertEvent({ ...EVENT, eventKey: "appointment-1:staff-2", staffId: "staff-2" });

    expect(fake.snapshot()).toHaveLength(2);
  });

  it("deletes idempotently", async () => {
    const fake = createFakeCalendarIntegration();
    const synced = await fake.upsertEvent(EVENT);
    const eventId = synced.status === "synced" ? synced.externalEventId : "";

    expect(await fake.deleteEvent({ staffId: "staff-1", externalEventId: eventId })).toEqual({
      status: "deleted",
      externalEventId: eventId,
    });
    expect(await fake.deleteEvent({ staffId: "staff-1", externalEventId: eventId })).toEqual({
      status: "deleted",
      externalEventId: eventId,
    });
    expect(fake.snapshot()).toHaveLength(0);
  });

  it("reports an invalid event instead of storing it", async () => {
    const fake = createFakeCalendarIntegration();

    expect(await fake.upsertEvent({ ...EVENT, endsAt: EVENT.startsAt })).toMatchObject({
      status: "unavailable",
      reason: "invalid_event",
    });
    expect(fake.snapshot()).toHaveLength(0);
  });
});

describe("createGoogleCalendarIntegration", () => {
  it("is not configured when the OAuth credentials are absent, and invents none", async () => {
    const google = createGoogleCalendarIntegration({});

    expect(google.configured).toBe(false);
    expect(await google.upsertEvent(EVENT)).toMatchObject({
      status: "unavailable",
      reason: "not_configured",
    });
    expect(await google.deleteEvent({ staffId: "staff-1", externalEventId: "id" })).toMatchObject({
      status: "unavailable",
      reason: "not_configured",
    });
  });

  it("still does not pretend to sync when credentials exist", async () => {
    const env = Object.fromEntries(GOOGLE_CALENDAR_ENV.map((name) => [name, "configured-value"]));
    const google = createGoogleCalendarIntegration(env);

    expect(google.configured).toBe(true);
    expect(await google.upsertEvent(EVENT)).toMatchObject({
      status: "unavailable",
      reason: "not_implemented",
    });
  });
});

describe("selectCalendarIntegration", () => {
  it("uses the fake outside production and Google in production", () => {
    expect(selectCalendarIntegration("development").provider).toBe("fake");
    expect(selectCalendarIntegration("test").provider).toBe("fake");
    expect(selectCalendarIntegration("production").provider).toBe("google");
  });
});
