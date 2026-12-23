/**
 * Calendar integration boundary (Phase 7 T4, A23).
 *
 * One-way sync: the database is authoritative and each barber's Google
 * Calendar is updated from it. Nothing is ever read back from the calendar, so
 * a calendar edit can never change a booking.
 *
 * The interface is small on purpose so the booking side never talks to Google
 * directly and tests swap in the fake:
 *
 * - `upsertEvent` creates or updates the event for one appointment and barber.
 *   The `eventKey` is stable for that pair, so a repeated call is an update,
 *   not a second event.
 * - `deleteEvent` removes it; deleting an event that is already gone is a
 *   success (idempotent).
 *
 * ## Implementations
 *
 * - The fake (development and tests) keeps events in memory and returns the
 *   same external id for a repeated `eventKey`.
 * - The Google stub reads OAuth credentials from the environment. They are
 *   NOT configured in this project and no value is ever invented here: without
 *   all of them every call is a visible `not_configured` result. With them the
 *   API calls are still not implemented (documented below), reported as
 *   `not_implemented` rather than pretending to sync.
 */

export type CalendarProviderName = "fake" | "google";

/** One appointment event to create or update. */
export interface CalendarEventInput {
  /**
   * Stable identity of this event: the appointment and the barber. A retry,
   * a reschedule or a concurrent sync of the same pair uses the same key.
   */
  eventKey: string;
  appointmentId: string;
  staffId: string;
  /** Event title, e.g. "Haircut - Asha". No mobile number or email. */
  summary: string;
  /** Short body: services and the booking reference. */
  description: string;
  location?: string;
  /** ISO instant of the appointment start. */
  startsAt: string;
  /** ISO instant of the appointment end (start + blocked time). */
  endsAt: string;
  /** IANA zone the event is written in (the shop zone). */
  timeZone: string;
}

export type CalendarUnavailableReason =
  | "not_configured"
  | "not_implemented"
  | "invalid_event"
  | "provider_error";

export type CalendarSyncResult =
  | { status: "synced"; externalEventId: string }
  | { status: "deleted"; externalEventId: string }
  | { status: "unavailable"; reason: CalendarUnavailableReason; detail?: string };

export interface DeleteCalendarEventInput {
  staffId: string;
  externalEventId: string;
}

export interface CalendarIntegration {
  readonly provider: CalendarProviderName;
  /** True only when this environment has working credentials/adapters. */
  readonly configured: boolean;
  upsertEvent(input: CalendarEventInput): Promise<CalendarSyncResult>;
  deleteEvent(input: DeleteCalendarEventInput): Promise<CalendarSyncResult>;
}

/** A valid event has a key, an appointment, a barber and a real start before end. */
export function validateCalendarEvent(input: CalendarEventInput): string | null {
  if (input.eventKey.trim().length === 0) {
    return "eventKey is required";
  }

  if (input.appointmentId.trim().length === 0 || input.staffId.trim().length === 0) {
    return "appointment and barber are required";
  }

  const startsMs = Date.parse(input.startsAt);
  const endsMs = Date.parse(input.endsAt);

  if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs) || endsMs <= startsMs) {
    return "startsAt and endsAt must be a real range";
  }

  return null;
}

// ---------------------------------------------------------------------------
// Fake (development and tests)
// ---------------------------------------------------------------------------

export interface FakeCalendarEvent {
  eventId: string;
  staffId: string;
  eventKey: string;
  input: CalendarEventInput;
  /** How many times upsertEvent was called for this event. */
  updates: number;
}

export interface FakeCalendarIntegration extends CalendarIntegration {
  readonly provider: "fake";
  readonly configured: true;
  /** Every stored event, for assertions. */
  snapshot(): FakeCalendarEvent[];
}

/**
 * The development calendar: no network, deterministic ids and idempotent
 * upserts. The id is derived from the event key, so a retried or concurrent
 * sync of the same appointment/barber returns the same external id.
 */
export function createFakeCalendarIntegration(): FakeCalendarIntegration {
  const events = new Map<string, FakeCalendarEvent>();

  return {
    provider: "fake",
    configured: true,
    async upsertEvent(input: CalendarEventInput): Promise<CalendarSyncResult> {
      const invalid = validateCalendarEvent(input);

      if (invalid !== null) {
        return { status: "unavailable", reason: "invalid_event", detail: invalid };
      }

      const eventId = `fake-cal-${input.eventKey}`;
      const existing = events.get(input.eventKey);

      events.set(input.eventKey, {
        eventId,
        staffId: input.staffId,
        eventKey: input.eventKey,
        input: { ...input },
        updates: (existing?.updates ?? 0) + 1,
      });

      return { status: "synced", externalEventId: eventId };
    },
    async deleteEvent(input: DeleteCalendarEventInput): Promise<CalendarSyncResult> {
      for (const [key, event] of events) {
        if (event.staffId === input.staffId && event.eventId === input.externalEventId) {
          events.delete(key);
          break;
        }
      }

      // Already gone is success: a retried delete is idempotent.
      return { status: "deleted", externalEventId: input.externalEventId };
    },
    snapshot(): FakeCalendarEvent[] {
      return [...events.values()].map((event) => ({ ...event, input: { ...event.input } }));
    },
  };
}

// ---------------------------------------------------------------------------
// Google (documented stub)
// ---------------------------------------------------------------------------

/**
 * OAuth credential names the Google implementation will read. They belong in
 * `.env.example` as names only - never a value in code or in this repository.
 */
export const GOOGLE_CALENDAR_ENV = [
  "GOOGLE_CALENDAR_CLIENT_ID",
  "GOOGLE_CALENDAR_CLIENT_SECRET",
  "GOOGLE_CALENDAR_REFRESH_TOKEN",
] as const;

/**
 * The Google Calendar implementation, not wired yet.
 *
 * Credentials are not configured for this project, and none is invented: with
 * any variable missing, every call returns `not_configured`.
 *
 * When they are provisioned, the implementation is expected to:
 * 1. exchange the refresh token for an access token
 *    (POST https://oauth2.googleapis.com/token, grant_type=refresh_token);
 * 2. resolve the barber's calendar id from configuration (each barber has their
 *    own calendar; a hard-coded shared calendar would leak every barber's
 *    schedule to all of them);
 * 3. `events.insert` for a new event, `events.patch` when it exists, and
 *    `events.delete` on cancel/reschedule-to-another-barber;
 * 4. use a deterministic event id derived from `eventKey` (Google ids are
 *    base32hex, 5-1024 chars) and treat a duplicate-id insert as "read back,
 *    then patch" - the same at-most-once shape as the outbox's idempotency key;
 * 5. treat 404 on delete as success, and 401/403/429/5xx as retryable
 *    `provider_error` so the next scan pass retries.
 *
 * None of that is implemented here: the stub fails visibly instead of
 * pretending a calendar was updated.
 */
export function createGoogleCalendarIntegration(
  env: Record<string, string | undefined> = process.env,
): CalendarIntegration {
  const configured = GOOGLE_CALENDAR_ENV.every((name) => (env[name] ?? "").trim().length > 0);

  const unavailable = (): CalendarSyncResult =>
    configured
      ? {
          status: "unavailable",
          reason: "not_implemented",
          detail: "The Google Calendar API calls are not implemented yet.",
        }
      : {
          status: "unavailable",
          reason: "not_configured",
          detail: `Google Calendar credentials are not configured (${GOOGLE_CALENDAR_ENV.join(", ")}).`,
        };

  return {
    provider: "google",
    configured,
    async upsertEvent(input: CalendarEventInput): Promise<CalendarSyncResult> {
      const invalid = validateCalendarEvent(input);

      return invalid === null
        ? unavailable()
        : { status: "unavailable", reason: "invalid_event", detail: invalid };
    },
    async deleteEvent(input: DeleteCalendarEventInput): Promise<CalendarSyncResult> {
      return input.externalEventId.trim().length === 0
        ? { status: "unavailable", reason: "invalid_event", detail: "event id is required" }
        : unavailable();
    },
  };
}

/**
 * The integration for this environment: the fake outside production, the
 * Google stub in production. Tests and services may pass their own.
 */
export function selectCalendarIntegration(
  environment: string = process.env.NODE_ENV ?? "development",
): CalendarIntegration {
  return environment === "production"
    ? createGoogleCalendarIntegration()
    : createFakeCalendarIntegration();
}
