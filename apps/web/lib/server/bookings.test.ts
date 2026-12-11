import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken } from "./manage-token";
import type { ServiceResult } from "./errors";
import {
  cancelBooking,
  confirmBooking,
  getBooking,
  rescheduleBooking,
  type ConfirmBookingRequest,
} from "./bookings";

const data = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  listAppointmentServices: vi.fn(),
  findCustomerByMobile: vi.fn(),
  findCustomerById: vi.fn(),
  createCustomer: vi.fn(),
  confirmAppointment: vi.fn(),
  upsertConsent: vi.fn(),
  findStaffName: vi.fn(),
  expireHoldRow: vi.fn(),
  getBookingSettings: vi.fn(),
  listNoShowStartsAt: vi.fn(),
  rescheduleAppointment: vi.fn(),
  cancelAppointment: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

const otp = vi.hoisted(() => ({ checkOtpCode: vi.fn(), consumeOtpCode: vi.fn() }));

vi.mock("@/lib/server/otp", () => otp);

const context = vi.hoisted(() => ({ loadBookingContext: vi.fn() }));

vi.mock("@/lib/server/booking-context", () => context);

const availability = vi.hoisted(() => ({
  buildAvailability: vi.fn(),
  alternativesFor: vi.fn(),
}));

vi.mock("@/lib/server/availability", () => availability);

const NOW = new Date("2026-12-14T00:00:00.000Z");
const TOKEN = "booking-manage-token";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const GUEST_ID = "d0000000-0000-4000-8000-000000000099";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";
const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";
const ALTERNATIVE = { startsAt: "2026-12-14T05:00:00.000Z", staffId: BARBER_ID };

/** A slot 35 minutes after NOW: inside working hours and the free window. */
const TARGET = "2026-12-14T05:00:00.000Z";

const FULL_SETTINGS = {
  timeZone: "Asia/Kolkata",
  slotStepMinutes: 15,
  cleanupBufferMinutes: 5,
  bookAheadDays: 30,
  minNoticeMinutes: 30,
  holdMinutes: 5,
  freeCancelHours: 2,
  depositPaise: 10000,
  depositAfterNoShows: 2,
  depositNoShowWindowDays: 90,
};

const VALID: ConfirmBookingRequest = {
  holdId: HOLD_ID,
  manageToken: TOKEN,
  mobile: "9876543210",
  otpCode: "123456",
  fullName: "Test Customer",
  consent: { bookingMessages: true, marketingMessages: false },
};

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: HOLD_ID,
    status: "held",
    manageTokenHash: hashManageToken(TOKEN),
    holdExpiresAt: "2026-12-14T00:05:00.000Z",
    customerId: GUEST_ID,
    staffId: BARBER_ID,
    startsAt: "2026-12-14T04:30:00.000Z",
    blockedUntil: "2026-12-14T05:05:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  data.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  data.listAppointmentServices.mockResolvedValue({
    status: "ok",
    data: [
      {
        serviceId: SERVICE_ID,
        serviceName: "Haircut",
        pricePaise: 20000,
        durationMinutes: 30,
        quantity: 1,
      },
    ],
  });
  data.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });
  data.findCustomerById.mockResolvedValue({
    status: "ok",
    data: { id: CUSTOMER_ID, fullName: "Test Customer", mobile: "+919876543210" },
  });
  data.createCustomer.mockResolvedValue({ status: "ok", data: CUSTOMER_ID });
  data.confirmAppointment.mockResolvedValue({ status: "ok", data: true });
  data.upsertConsent.mockResolvedValue({ status: "ok", data: true });
  data.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  data.expireHoldRow.mockResolvedValue({ status: "ok", data: true });
  data.getBookingSettings.mockResolvedValue({ status: "ok", data: FULL_SETTINGS });
  data.listNoShowStartsAt.mockResolvedValue({ status: "ok", data: [] });
  data.rescheduleAppointment.mockResolvedValue({ status: "ok", data: "ok" });
  data.cancelAppointment.mockResolvedValue({ status: "ok", data: true });
  data.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  otp.checkOtpCode.mockResolvedValue({ status: "ok", data: { otpId: "otp-1", maxAttempts: 5 } });
  otp.consumeOtpCode.mockResolvedValue(true);
  context.loadBookingContext.mockResolvedValue({
    status: "ok",
    data: { settings: FULL_SETTINGS },
  });
  availability.buildAvailability.mockReturnValue({
    status: "ok",
    data: {
      service: {},
      from: "2026-12-14",
      to: "2026-12-14",
      timeZone: "Asia/Kolkata",
      barbers: [],
      anyBarber: [],
    },
  });
  availability.alternativesFor.mockReturnValue([ALTERNATIVE]);
});

function withSlot(staffId = BARBER_ID, slots: string[] = [TARGET]) {
  availability.buildAvailability.mockReturnValue({
    status: "ok",
    data: {
      service: {},
      from: "2026-12-14",
      to: "2026-12-14",
      timeZone: "Asia/Kolkata",
      barbers: [{ staffId, displayName: "Barber A", slots }],
      anyBarber: slots.map((startsAt) => ({ startsAt, staffId })),
    },
  });
}

describe("confirmBooking", () => {
  it("confirms a live hold, records consents and consumes the OTP", async () => {
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(data.confirmAppointment).toHaveBeenCalledWith(HOLD_ID, CUSTOMER_ID, NOW.toISOString());
    expect(data.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "booking_messages", granted: true }),
    );
    expect(data.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "marketing_messages", granted: false }),
    );
    expect(otp.consumeOtpCode).toHaveBeenCalledWith("otp-1", 5, NOW);
    expect(booking).toMatchObject({
      id: HOLD_ID,
      status: "confirmed",
      manageToken: TOKEN,
      staffName: "Barber A",
      pricePaise: 20000,
      services: [{ name: "Haircut", pricePaise: 20000 }],
    });
  });

  it("records no marketing consent when the customer was not asked", async () => {
    await confirmBooking({ ...VALID, consent: { bookingMessages: false } }, NOW);

    expect(data.upsertConsent).toHaveBeenCalledTimes(1);
    expect(data.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "booking_messages", granted: false }),
    );
  });

  it("re-checks an expired hold before the OTP and answers 409 with alternatives", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ holdExpiresAt: "2026-12-13T23:59:00.000Z" }),
    });

    const result = await confirmBooking(VALID, NOW);

    expect(result.status).toBe("error");

    if (result.status === "error") {
      expect(result.error.code).toBe("HOLD_EXPIRED");
      expect(result.error.status).toBe(409);
      expect(result.error.details).toEqual({ alternatives: [ALTERNATIVE] });
    }

    expect(data.expireHoldRow).toHaveBeenCalledWith(HOLD_ID);
    expect(otp.checkOtpCode).not.toHaveBeenCalled();
    expect(data.confirmAppointment).not.toHaveBeenCalled();
  });

  it("returns an already-confirmed booking unchanged on retry, without a second OTP", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "confirmed" }),
    });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.manageToken).toBe(TOKEN);
    expect(otp.checkOtpCode).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
    expect(data.confirmAppointment).not.toHaveBeenCalled();
  });

  it("answers a wrong manage token exactly like an unknown hold", async () => {
    const result = await confirmBooking({ ...VALID, manageToken: "wrong-token" }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("HOLD_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
    expect(otp.checkOtpCode).not.toHaveBeenCalled();
  });

  it("still succeeds when a concurrent confirm won the claim", async () => {
    data.confirmAppointment.mockResolvedValue({ status: "ok", data: false });
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.status).toBe("confirmed");
    expect(otp.consumeOtpCode).toHaveBeenCalledTimes(1);
  });

  it("propagates an OTP failure and confirms nothing", async () => {
    otp.checkOtpCode.mockResolvedValue({
      status: "error",
      error: { code: "OTP_INVALID", message: "That code is not correct.", status: 401 },
    });

    const result = await confirmBooking(VALID, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("OTP_INVALID");
    expect(data.confirmAppointment).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });

  it("reuses an existing customer for the mobile", async () => {
    data.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Existing Customer" },
    });

    await confirmBooking(VALID, NOW);

    expect(data.createCustomer).not.toHaveBeenCalled();
  });

  it("creates the customer when the mobile is new", async () => {
    await confirmBooking(VALID, NOW);

    expect(data.createCustomer).toHaveBeenCalledWith({
      fullName: "Test Customer",
      mobile: "+919876543210",
    });
  });

  it("includes the A8 deposit decision in the confirmed details", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "confirmed" }),
    });
    data.listNoShowStartsAt.mockResolvedValue({
      status: "ok",
      data: ["2026-11-01T05:00:00.000Z", "2026-12-01T05:00:00.000Z"],
    });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.depositRequired).toBe(true);
    expect(booking.depositPaise).toBe(10000);
  });
});

describe("getBooking", () => {
  it("returns the booking when the manage token matches", async () => {
    const booking = ok(await getBooking(HOLD_ID, TOKEN));

    expect(booking).toMatchObject({ id: HOLD_ID, customer: { mobile: "+919876543210" } });
    expect(booking).not.toHaveProperty("manageToken");
  });

  it("answers a wrong token like an unknown id", async () => {
    const result = await getBooking(HOLD_ID, "wrong-token");

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
  });

  it("requires a token and a uuid", async () => {
    const noToken = await getBooking(HOLD_ID, "");
    const badId = await getBooking("not-a-uuid", TOKEN);

    expect(noToken.status === "error" ? noToken.error.code : null).toBe("UNAUTHORIZED");
    expect(badId.status === "error" ? badId.error.code : null).toBe("VALIDATION_ERROR");
  });

  it("reports the deposit when the customer has two no-shows in the window", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ customerId: CUSTOMER_ID }),
    });
    data.listNoShowStartsAt.mockResolvedValue({
      status: "ok",
      data: ["2026-11-01T05:00:00.000Z", "2026-12-01T05:00:00.000Z"],
    });

    const booking = ok(await getBooking(HOLD_ID, TOKEN, NOW));

    expect(booking.depositRequired).toBe(true);
    expect(booking.depositPaise).toBe(10000);
    expect(data.listNoShowStartsAt).toHaveBeenCalledWith(
      CUSTOMER_ID,
      "2026-09-15T00:00:00.000Z", // now - 90 days
    );
  });
});

describe("rescheduleBooking", () => {
  function confirmed(overrides: Record<string, unknown> = {}) {
    return appointment({ status: "confirmed", ...overrides });
  }

  it("moves a confirmed booking to a free slot, keeping status confirmed", async () => {
    withSlot();
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: confirmed() })
      .mockResolvedValue({
        status: "ok",
        data: confirmed({ startsAt: TARGET, blockedUntil: "2026-12-14T05:35:00.000Z" }),
      });

    const moved = ok(await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW));

    expect(data.rescheduleAppointment).toHaveBeenCalledWith({
      id: HOLD_ID,
      startsAt: TARGET,
      blockedUntil: "2026-12-14T05:35:00.000Z", // 30 min service + 5 min buffer
      staffId: BARBER_ID,
      durationMinutes: 30,
      pricePaise: 20000,
    });
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.reschedule", entityId: HOLD_ID }),
    );
    expect(moved.previousStartsAt).toBe("2026-12-14T04:30:00.000Z");
    expect(moved.status).toBe("confirmed");
    expect(moved.startsAt).toBe(TARGET);
  });

  it("excludes the appointment itself from the busy intervals", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(context.loadBookingContext).toHaveBeenCalledWith(
      SERVICE_ID,
      expect.any(Date),
      expect.any(Date),
      { excludeAppointmentId: HOLD_ID },
    );
  });

  it("is idempotent at the target time: success with no update and no audit", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: TARGET }),
    });

    const moved = ok(await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW));

    expect(moved.startsAt).toBe(TARGET);
    expect(data.rescheduleAppointment).not.toHaveBeenCalled();
    expect(data.insertAuditLog).not.toHaveBeenCalled();
  });

  it("refuses after the free window with RESCHEDULE_WINDOW_CLOSED", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: "2026-12-14T01:00:00.000Z" }),
    });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("RESCHEDULE_WINDOW_CLOSED");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
    expect(data.rescheduleAppointment).not.toHaveBeenCalled();
  });

  it("answers a taken slot with 409 and alternatives", async () => {
    withSlot(BARBER_ID, ["2026-12-14T06:00:00.000Z"]);
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.details : null).toEqual({
      alternatives: [ALTERNATIVE],
    });
    expect(data.rescheduleAppointment).not.toHaveBeenCalled();
  });

  it("maps an exclusion-constraint race to 409", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    data.rescheduleAppointment.mockResolvedValue({ status: "ok", data: "conflict" });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
  });

  it("treats a lost race that already moved to the same target as success", async () => {
    withSlot();
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: confirmed() })
      .mockResolvedValue({
        status: "ok",
        data: confirmed({ startsAt: TARGET, blockedUntil: "2026-12-14T05:35:00.000Z" }),
      });
    data.rescheduleAppointment.mockResolvedValue({ status: "ok", data: "not_found" });

    const moved = ok(await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW));

    expect(moved.startsAt).toBe(TARGET);
    expect(data.insertAuditLog).not.toHaveBeenCalled();
  });

  it("answers a wrong manage token exactly like an unknown booking", async () => {
    const result = await rescheduleBooking(HOLD_ID, "wrong-token", { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
  });

  it("refuses a cancelled booking", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ status: "cancelled" }),
    });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_RESCHEDULABLE");
  });

  it("rejects a startsAt without an offset before touching the database", async () => {
    const result = await rescheduleBooking(
      HOLD_ID,
      TOKEN,
      { startsAt: "2026-12-14T05:00:00" },
      NOW,
    );

    expect(result.status === "error" ? result.error.code : null).toBe("VALIDATION_ERROR");
    expect(data.findAppointmentById).not.toHaveBeenCalled();
  });
});

describe("cancelBooking", () => {
  function confirmed(overrides: Record<string, unknown> = {}) {
    return appointment({ status: "confirmed", ...overrides });
  }

  it("cancels inside the free window without the late flag", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(data.cancelAppointment).toHaveBeenCalledWith({
      id: HOLD_ID,
      nowIso: NOW.toISOString(),
      cancelReason: "customer_cancelled",
    });
    expect(cancelled).toMatchObject({ id: HOLD_ID, status: "cancelled", late: false });
    expect(cancelled.freeCancellationUntil).toBe("2026-12-14T02:30:00.000Z");
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.cancel", entityId: HOLD_ID }),
    );
  });

  it("still cancels after the free window but flags it late", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: "2026-12-14T01:30:00.000Z" }),
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.late).toBe(true);
    expect(data.cancelAppointment).toHaveBeenCalledWith(
      expect.objectContaining({ cancelReason: "customer_cancelled_late" }),
    );
  });

  it("keeps a customer reason when one is given", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    await cancelBooking(HOLD_ID, TOKEN, { reason: "feeling unwell" }, NOW);

    expect(data.cancelAppointment).toHaveBeenCalledWith(
      expect.objectContaining({ cancelReason: "feeling unwell" }),
    );
  });

  it("is idempotent: cancelling twice succeeds without a second update", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ status: "cancelled", cancelledAt: "2026-12-13T20:00:00.000Z" }),
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.late).toBe(false);
    expect(data.cancelAppointment).not.toHaveBeenCalled();
  });

  it("refuses once the appointment has started", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: "2026-12-13T23:00:00.000Z" }),
    });

    const result = await cancelBooking(HOLD_ID, TOKEN, {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("CANCEL_WINDOW_CLOSED");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
    expect(data.cancelAppointment).not.toHaveBeenCalled();
  });

  it("answers a wrong manage token exactly like an unknown booking", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    const result = await cancelBooking(HOLD_ID, "wrong-token", {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(data.cancelAppointment).not.toHaveBeenCalled();
  });

  it("treats a lost race where another request cancelled as success", async () => {
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: confirmed() })
      .mockResolvedValue({
        status: "ok",
        data: confirmed({ status: "cancelled", cancelledAt: NOW.toISOString() }),
      });
    data.cancelAppointment.mockResolvedValue({ status: "ok", data: false });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
  });
});
