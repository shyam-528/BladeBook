import { beforeEach, describe, expect, it, vi } from "vitest";

const booking = vi.hoisted(() => ({
  SETTINGS_DEFAULTS: {
    timeZone: "Asia/Kolkata",
    cleanupBufferMinutes: 5,
  },
  findCustomerById: vi.fn(),
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
  upsertConsent: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => booking);

const data = vi.hoisted(() => ({
  listAppointmentServiceLines: vi.fn(),
  listConsents: vi.fn(),
  listCustomerAppointments: vi.fn(),
  listStaffDisplayNames: vi.fn(),
  updateCustomerFullName: vi.fn(),
}));

vi.mock("@/lib/data/customer", () => data);

const session = vi.hoisted(() => ({ requireSession: vi.fn() }));

vi.mock("@/lib/server/session", () => session);

import type { ServiceResult } from "./errors";
import { getMyAppointments, getMyPreferences, updateMyPreferences, type MyPreferences } from "./me";

const NOW = new Date("2026-12-15T10:00:00.000Z");
const CUSTOMER = {
  id: "d0000000-0000-4000-8000-000000000001",
  fullName: "Asha Rao",
  mobile: "+919876543210",
};
const STAFF_A = "d0000000-0000-4000-8000-000000000003";
const STAFF_B = "d0000000-0000-4000-8000-000000000004";
const TOKEN = "v1.payload.signature";

function appointment(
  overrides: Partial<{
    id: string;
    status: string;
    startsAt: string;
    blockedUntil: string;
    durationMinutes: number;
    pricePaise: number;
    staffId: string;
    cancelledAt: string | null;
    createdAt: string;
  }> = {},
) {
  return {
    id: "d0000000-0000-4000-8000-000000000010",
    status: "confirmed",
    startsAt: "2026-12-16T05:00:00.000Z",
    blockedUntil: "2026-12-16T05:45:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    staffId: STAFF_A,
    cancelledAt: null,
    createdAt: "2026-12-10T09:00:00.000Z",
    ...overrides,
  };
}

function consent(
  type: "booking_messages" | "marketing_messages",
  overrides: Partial<{
    granted: boolean;
    grantedAt: string | null;
    revokedAt: string | null;
    updatedAt: string;
  }> = {},
) {
  return {
    type,
    granted: true,
    grantedAt: "2026-12-01T00:00:00.000Z",
    revokedAt: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function expectError<T>(result: ServiceResult<T>): { code: string; status: number } {
  if (result.status !== "error") {
    throw new Error("expected an error result");
  }

  return result.error;
}

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.requireSession.mockResolvedValue({ status: "ok", data: { customer: CUSTOMER } });
  booking.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata", cleanupBufferMinutes: 5 },
  });
  booking.findCustomerById.mockResolvedValue({ status: "ok", data: CUSTOMER });
  booking.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  booking.upsertConsent.mockResolvedValue({ status: "ok", data: true });
  data.listCustomerAppointments.mockResolvedValue({ status: "ok", data: [] });
  data.listAppointmentServiceLines.mockResolvedValue({ status: "ok", data: [] });
  data.listStaffDisplayNames.mockResolvedValue({ status: "ok", data: {} });
  data.listConsents.mockResolvedValue({ status: "ok", data: [] });
  data.updateCustomerFullName.mockResolvedValue({ status: "ok", data: true });
});

describe("getMyAppointments", () => {
  it("passes the session error through before reading anything", async () => {
    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const error = expectError(await getMyAppointments(TOKEN, NOW));

    expect(error.code).toBe("SESSION_INVALID");
    expect(data.listCustomerAppointments).not.toHaveBeenCalled();
  });

  it("returns an empty page without extra reads when there are no appointments", async () => {
    const result = ok(await getMyAppointments(TOKEN, NOW));

    expect(result).toEqual({
      customer: { fullName: CUSTOMER.fullName, mobile: CUSTOMER.mobile },
      timeZone: "Asia/Kolkata",
      generatedAt: NOW.toISOString(),
      upcoming: [],
      history: [],
    });
    expect(data.listCustomerAppointments).toHaveBeenCalledWith(CUSTOMER.id, 200);
    expect(data.listAppointmentServiceLines).not.toHaveBeenCalled();
    expect(data.listStaffDisplayNames).not.toHaveBeenCalled();
  });

  it("splits upcoming and history on the server from status and blockedUntil", async () => {
    data.listCustomerAppointments.mockResolvedValue({
      status: "ok",
      data: [
        appointment({
          id: "later",
          startsAt: "2026-12-20T06:00:00.000Z",
          blockedUntil: "2026-12-20T06:45:00.000Z",
        }),
        appointment({
          id: "next",
          startsAt: "2026-12-16T05:00:00.000Z",
          blockedUntil: "2026-12-16T05:45:00.000Z",
        }),
        appointment({
          id: "done",
          status: "completed",
          startsAt: "2026-12-01T05:00:00.000Z",
          blockedUntil: "2026-12-01T05:45:00.000Z",
        }),
        appointment({
          id: "cancelled-future",
          status: "cancelled",
          startsAt: "2026-12-18T05:00:00.000Z",
          blockedUntil: "2026-12-18T05:45:00.000Z",
          cancelledAt: "2026-12-14T05:00:00.000Z",
        }),
        appointment({
          id: "expired",
          startsAt: "2026-12-14T05:00:00.000Z",
          blockedUntil: "2026-12-14T05:45:00.000Z",
        }),
      ],
    });

    const result = ok(await getMyAppointments(TOKEN, NOW));

    expect(result.upcoming.map((item) => item.id)).toEqual(["next", "later"]);
    expect(result.history.map((item) => item.id)).toEqual(["cancelled-future", "expired", "done"]);
  });

  it("treats checked_in and in_service as upcoming, and never shows a held row", async () => {
    data.listCustomerAppointments.mockResolvedValue({
      status: "ok",
      data: [
        appointment({
          id: "checked-in",
          status: "checked_in",
          startsAt: "2026-12-15T10:20:00.000Z",
          blockedUntil: "2026-12-15T11:00:00.000Z",
        }),
        appointment({
          id: "held",
          status: "held",
          startsAt: "2026-12-15T10:30:00.000Z",
          blockedUntil: "2026-12-15T11:10:00.000Z",
        }),
      ],
    });

    const result = ok(await getMyAppointments(TOKEN, NOW));

    expect(result.upcoming.map((item) => item.id)).toEqual(["checked-in"]);
    // The held row is removed before the child reads happen.
    expect(data.listAppointmentServiceLines).toHaveBeenCalledWith(["checked-in"]);
    expect(data.listStaffDisplayNames).toHaveBeenCalledWith([STAFF_A]);
  });

  it("adds service names, prices, durations and staff names", async () => {
    data.listCustomerAppointments.mockResolvedValue({
      status: "ok",
      data: [
        appointment({ id: "a1", staffId: STAFF_A }),
        appointment({
          id: "a2",
          staffId: STAFF_B,
          startsAt: "2026-12-17T05:00:00.000Z",
          blockedUntil: "2026-12-17T06:00:00.000Z",
          pricePaise: 35000,
        }),
      ],
    });
    data.listAppointmentServiceLines.mockResolvedValue({
      status: "ok",
      data: [
        {
          appointmentId: "a1",
          serviceId: "service-a",
          serviceName: "Skin fade",
          pricePaise: 20000,
          durationMinutes: 30,
          quantity: 1,
        },
        {
          appointmentId: "a1",
          serviceId: "service-b",
          serviceName: "Beard trim",
          pricePaise: 8000,
          durationMinutes: 15,
          quantity: 1,
        },
      ],
    });
    data.listStaffDisplayNames.mockResolvedValue({
      status: "ok",
      data: { [STAFF_A]: "Bilal" },
    });

    const result = ok(await getMyAppointments(TOKEN, NOW));
    const first = result.upcoming[0];

    expect(first?.staffName).toBe("Bilal");
    expect(first?.services).toEqual([
      {
        serviceId: "service-a",
        name: "Skin fade",
        pricePaise: 20000,
        durationMinutes: 30,
        quantity: 1,
      },
      {
        serviceId: "service-b",
        name: "Beard trim",
        pricePaise: 8000,
        durationMinutes: 15,
        quantity: 1,
      },
    ]);
    // An unknown staff id is null, never invented.
    expect(result.upcoming[1]?.staffName).toBeNull();
    expect(result.upcoming[1]?.services).toEqual([]);
  });

  it("never includes a manage token", async () => {
    data.listCustomerAppointments.mockResolvedValue({
      status: "ok",
      data: [appointment({ id: "a1" })],
    });

    const result = ok(await getMyAppointments(TOKEN, NOW));
    const serialised = JSON.stringify(result);

    expect(serialised).not.toContain("manageToken");
    expect(serialised).not.toContain("manage_token");
    expect(Object.keys(result.upcoming[0] ?? {})).not.toContain("manageToken");
  });

  it("falls back to the documented time zone when settings fail", async () => {
    booking.getBookingSettings.mockResolvedValue({ status: "error" });

    const result = ok(await getMyAppointments(TOKEN, NOW));

    expect(result.timeZone).toBe("Asia/Kolkata");
  });

  it("maps a data failure to INTERNAL_ERROR without a partial page", async () => {
    data.listCustomerAppointments.mockResolvedValue({ status: "error" });

    const error = expectError(await getMyAppointments(TOKEN, NOW));

    expect(error.code).toBe("INTERNAL_ERROR");
    expect(error.status).toBe(500);
  });

  it("fails closed when the service lines or staff names cannot be read", async () => {
    data.listCustomerAppointments.mockResolvedValue({
      status: "ok",
      data: [appointment({ id: "a1" })],
    });
    data.listStaffDisplayNames.mockResolvedValue({ status: "error" });

    expect(expectError(await getMyAppointments(TOKEN, NOW)).code).toBe("INTERNAL_ERROR");

    data.listStaffDisplayNames.mockResolvedValue({ status: "ok", data: {} });
    data.listAppointmentServiceLines.mockResolvedValue({ status: "error" });

    expect(expectError(await getMyAppointments(TOKEN, NOW)).code).toBe("INTERNAL_ERROR");
  });
});

describe("getMyPreferences", () => {
  it("reads missing consent rows as not granted", async () => {
    const result = ok(await getMyPreferences(TOKEN, NOW));

    expect(result).toEqual({
      customer: { fullName: CUSTOMER.fullName, mobile: CUSTOMER.mobile },
      consents: {
        bookingMessages: { granted: false, grantedAt: null, revokedAt: null, updatedAt: null },
        marketingMessages: { granted: false, grantedAt: null, revokedAt: null, updatedAt: null },
      },
    });
  });

  it("returns each stored consent with its timestamps", async () => {
    data.listConsents.mockResolvedValue({
      status: "ok",
      data: [
        consent("booking_messages"),
        consent("marketing_messages", {
          granted: false,
          grantedAt: "2026-11-01T00:00:00.000Z",
          revokedAt: "2026-12-05T00:00:00.000Z",
          updatedAt: "2026-12-05T00:00:00.000Z",
        }),
      ],
    });

    const result = ok(await getMyPreferences(TOKEN, NOW));

    expect(result.consents.bookingMessages.granted).toBe(true);
    expect(result.consents.marketingMessages).toEqual({
      granted: false,
      grantedAt: "2026-11-01T00:00:00.000Z",
      revokedAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
  });

  it("passes a session error through", async () => {
    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    expect(expectError(await getMyPreferences(TOKEN, NOW)).code).toBe("SESSION_INVALID");
    expect(data.listConsents).not.toHaveBeenCalled();
  });

  it("maps a consent read failure to 500", async () => {
    data.listConsents.mockResolvedValue({ status: "error" });

    const error = expectError(await getMyPreferences(TOKEN, NOW));

    expect(error.code).toBe("INTERNAL_ERROR");
    expect(error.status).toBe(500);
  });
});

describe("updateMyPreferences", () => {
  it("rejects an empty change before reading or writing", async () => {
    const error = expectError(await updateMyPreferences(TOKEN, {}, NOW));

    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.status).toBe(400);
    expect(data.listConsents).not.toHaveBeenCalled();
    expect(booking.upsertConsent).not.toHaveBeenCalled();
    expect(data.updateCustomerFullName).not.toHaveBeenCalled();
  });

  it("renames the customer and audits the before/after state", async () => {
    booking.findCustomerById.mockResolvedValue({
      status: "ok",
      data: { ...CUSTOMER, fullName: "Asha R. Rao" },
    });

    const result: MyPreferences = ok(
      await updateMyPreferences(TOKEN, { fullName: "Asha R. Rao" }, NOW),
    );

    expect(result.customer.fullName).toBe("Asha R. Rao");
    expect(data.updateCustomerFullName).toHaveBeenCalledWith(CUSTOMER.id, "Asha R. Rao");
    expect(booking.upsertConsent).not.toHaveBeenCalled();
    expect(booking.insertAuditLog).toHaveBeenCalledWith({
      action: "customer.preferences",
      entityTable: "customers",
      entityId: CUSTOMER.id,
      actorRole: "customer_session",
      before: {
        fullName: CUSTOMER.fullName,
        consents: {
          bookingMessages: { granted: false, grantedAt: null, revokedAt: null, updatedAt: null },
          marketingMessages: { granted: false, grantedAt: null, revokedAt: null, updatedAt: null },
        },
      },
      after: {
        fullName: "Asha R. Rao",
        consents: expect.any(Object),
      },
    });
  });

  it("skips the write when the name is unchanged", async () => {
    await updateMyPreferences(TOKEN, { fullName: CUSTOMER.fullName }, NOW);

    expect(data.updateCustomerFullName).not.toHaveBeenCalled();
  });

  it("grants one consent without touching the other", async () => {
    const existing = consent("marketing_messages", { granted: false });
    data.listConsents
      .mockResolvedValueOnce({ status: "ok", data: [existing] })
      .mockResolvedValueOnce({
        status: "ok",
        data: [consent("booking_messages"), existing],
      });

    const result = ok(
      await updateMyPreferences(TOKEN, { consents: { bookingMessages: true } }, NOW),
    );

    expect(booking.upsertConsent).toHaveBeenCalledTimes(1);
    expect(booking.upsertConsent).toHaveBeenCalledWith({
      customerId: CUSTOMER.id,
      type: "booking_messages",
      granted: true,
      source: "preferences",
      nowIso: NOW.toISOString(),
      grantedAtIso: NOW.toISOString(),
    });
    expect(result.consents.bookingMessages.granted).toBe(true);
    expect(result.consents.marketingMessages.granted).toBe(false);
  });

  it("revokes a consent while preserving its last grant time", async () => {
    data.listConsents
      .mockResolvedValueOnce({
        status: "ok",
        data: [consent("marketing_messages")],
      })
      .mockResolvedValueOnce({
        status: "ok",
        data: [
          consent("marketing_messages", {
            granted: false,
            grantedAt: "2026-12-01T00:00:00.000Z",
            revokedAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
          }),
        ],
      });

    const result = ok(
      await updateMyPreferences(TOKEN, { consents: { marketingMessages: false } }, NOW),
    );

    expect(booking.upsertConsent).toHaveBeenCalledWith({
      customerId: CUSTOMER.id,
      type: "marketing_messages",
      granted: false,
      source: "preferences",
      nowIso: NOW.toISOString(),
      grantedAtIso: "2026-12-01T00:00:00.000Z",
    });
    expect(result.consents.marketingMessages.revokedAt).toBe(NOW.toISOString());
  });

  it("keeps grantedAt null when revoking a never-granted consent", async () => {
    await updateMyPreferences(TOKEN, { consents: { bookingMessages: false } }, NOW);

    expect(booking.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "booking_messages",
        granted: false,
        grantedAtIso: null,
      }),
    );
  });

  it("writes two consents independently in one request", async () => {
    await updateMyPreferences(
      TOKEN,
      { consents: { bookingMessages: true, marketingMessages: false } },
      NOW,
    );

    expect(booking.upsertConsent).toHaveBeenCalledTimes(2);
    expect(booking.upsertConsent.mock.calls.map((call) => call[0].type)).toEqual([
      "booking_messages",
      "marketing_messages",
    ]);
  });

  it("fails the request when a consent cannot be stored", async () => {
    booking.upsertConsent.mockResolvedValue({ status: "error" });

    const error = expectError(
      await updateMyPreferences(TOKEN, { consents: { bookingMessages: true } }, NOW),
    );

    expect(error.code).toBe("INTERNAL_ERROR");
    expect(booking.insertAuditLog).not.toHaveBeenCalled();
  });

  it("still succeeds when the audit write fails, because the consent rows are the record", async () => {
    booking.insertAuditLog.mockResolvedValue({ status: "error" });

    const result = ok(
      await updateMyPreferences(TOKEN, { consents: { bookingMessages: true } }, NOW),
    );

    expect(result.customer.fullName).toBe(CUSTOMER.fullName);
  });

  it("answers 401 when the customer disappeared between reads", async () => {
    booking.findCustomerById.mockResolvedValue({ status: "ok", data: null });

    const error = expectError(await updateMyPreferences(TOKEN, { fullName: "New Name" }, NOW));

    expect(error.code).toBe("SESSION_INVALID");
    expect(error.status).toBe(401);
  });

  it("answers 401 when the rename matched no row", async () => {
    data.updateCustomerFullName.mockResolvedValue({ status: "ok", data: false });

    const error = expectError(await updateMyPreferences(TOKEN, { fullName: "New Name" }, NOW));

    expect(error.code).toBe("SESSION_INVALID");
    expect(booking.insertAuditLog).not.toHaveBeenCalled();
  });

  it("maps a session, consent or rename data error to a safe failure", async () => {
    data.listConsents.mockResolvedValue({ status: "error" });

    expect(expectError(await updateMyPreferences(TOKEN, { fullName: "X" }, NOW)).code).toBe(
      "INTERNAL_ERROR",
    );

    data.listConsents.mockResolvedValue({ status: "ok", data: [] });
    data.updateCustomerFullName.mockResolvedValue({ status: "error" });

    expect(expectError(await updateMyPreferences(TOKEN, { fullName: "X" }, NOW)).code).toBe(
      "INTERNAL_ERROR",
    );

    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    expect(expectError(await updateMyPreferences(TOKEN, { fullName: "X" }, NOW)).code).toBe(
      "SESSION_INVALID",
    );
  });

  it("answers 500 when the refreshed consent read fails", async () => {
    data.listConsents
      .mockResolvedValueOnce({ status: "ok", data: [] })
      .mockResolvedValueOnce({ status: "error" });

    const error = expectError(
      await updateMyPreferences(TOKEN, { consents: { bookingMessages: true } }, NOW),
    );

    expect(error.code).toBe("INTERNAL_ERROR");
  });
});
