import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  findAppointmentCalendarSource,
  listCalendarSyncCandidates,
  removeCalendarEventRow,
  saveCalendarEventRow,
} from "./calendar-sync";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/payments.test.ts. */
function thenableQuery(result: QueryResult) {
  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(result).then(onFulfilled),
  };

  return builder;
}

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("listCalendarSyncCandidates", () => {
  it("calls the candidate RPC and maps the kind", async () => {
    const rpc = vi.fn(() =>
      Promise.resolve({
        data: [
          { appointment_id: "appointment-1", kind: "upsert" },
          { appointment_id: "appointment-2", kind: "delete" },
        ],
        error: null,
      }),
    );

    mocks.getSupabaseAdminClient.mockReturnValue({ rpc });

    await expect(
      listCalendarSyncCandidates({
        provider: "fake",
        nowIso: "2026-12-17T10:00:00.000Z",
        horizonIso: "2027-01-16T10:00:00.000Z",
        limit: 25,
      }),
    ).resolves.toEqual({
      status: "ok",
      data: [
        { appointmentId: "appointment-1", kind: "upsert" },
        { appointmentId: "appointment-2", kind: "delete" },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("list_calendar_sync_candidates", {
      p_provider: "fake",
      p_now: "2026-12-17T10:00:00.000Z",
      p_horizon: "2027-01-16T10:00:00.000Z",
      p_limit: 25,
    });
  });

  it("fails closed without a client or on an RPC error", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue(null);
    await expect(
      listCalendarSyncCandidates({ provider: "fake", nowIso: "a", horizonIso: "b", limit: 1 }),
    ).resolves.toEqual({ status: "error" });

    mocks.getSupabaseAdminClient.mockReturnValue({
      rpc: vi.fn(() => Promise.resolve({ data: null, error: { message: "boom" } })),
    });
    await expect(
      listCalendarSyncCandidates({ provider: "fake", nowIso: "a", horizonIso: "b", limit: 1 }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("saveCalendarEventRow", () => {
  it("upserts on the appointment, barber and provider key", async () => {
    const upsert = vi.fn(() => Promise.resolve({ error: null }));

    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => ({ upsert })),
    });

    await expect(
      saveCalendarEventRow({
        appointmentId: "appointment-1",
        staffId: "staff-1",
        provider: "fake",
        externalEventId: "fake-cal-1",
        syncedStartsAt: "2026-12-17T10:00:00.000Z",
        nowIso: "2026-12-17T09:00:00.000Z",
      }),
    ).resolves.toEqual({ status: "ok", data: true });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        appointment_id: "appointment-1",
        staff_id: "staff-1",
        provider: "fake",
        external_event_id: "fake-cal-1",
        synced_starts_at: "2026-12-17T10:00:00.000Z",
      }),
      { onConflict: "appointment_id,staff_id,provider" },
    );
  });

  it("reports a write error", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => ({
        upsert: vi.fn(() => Promise.resolve({ error: { message: "boom" } })),
      })),
    });

    await expect(
      saveCalendarEventRow({
        appointmentId: "a",
        staffId: "s",
        provider: "fake",
        externalEventId: "e",
        syncedStartsAt: "2026-12-17T10:00:00.000Z",
        nowIso: "2026-12-17T09:00:00.000Z",
      }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("removeCalendarEventRow", () => {
  it("deletes by id", async () => {
    const eq = vi.fn(() => Promise.resolve({ error: null }));
    const deleteRow = vi.fn(() => ({ eq }));

    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => ({ delete: deleteRow })),
    });

    await expect(removeCalendarEventRow("event-1")).resolves.toEqual({
      status: "ok",
      data: true,
    });
    expect(eq).toHaveBeenCalledWith("id", "event-1");
  });
});

describe("findAppointmentCalendarSource", () => {
  it("maps the appointment, customer name and service lines", async () => {
    const appointment = thenableQuery({
      data: {
        id: "appointment-1",
        staff_id: "staff-1",
        status: "confirmed",
        starts_at: "2026-12-17T10:00:00.000Z",
        blocked_until: "2026-12-17T10:35:00.000Z",
        customer_id: "customer-1",
      },
      error: null,
    });
    const customer = thenableQuery({ data: { full_name: "Asha" }, error: null });
    const services = thenableQuery({
      data: [{ service_name: "Haircut" }, { service_name: "Beard trim" }],
      error: null,
    });
    const tables: Record<string, unknown> = {
      appointments: appointment,
      customers: customer,
      appointment_services: services,
    };

    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn((table: string) => tables[table]),
    });

    await expect(findAppointmentCalendarSource("appointment-1")).resolves.toEqual({
      status: "ok",
      data: {
        id: "appointment-1",
        staffId: "staff-1",
        status: "confirmed",
        startsAt: "2026-12-17T10:00:00.000Z",
        blockedUntil: "2026-12-17T10:35:00.000Z",
        customerName: "Asha",
        serviceNames: ["Haircut", "Beard trim"],
      },
    });
  });

  it("returns null when the appointment no longer exists", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue({
      from: vi.fn(() => thenableQuery({ data: null, error: null })),
    });

    await expect(findAppointmentCalendarSource("missing")).resolves.toEqual({
      status: "ok",
      data: null,
    });
  });
});
