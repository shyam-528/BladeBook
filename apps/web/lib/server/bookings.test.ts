import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken } from "./manage-token";
import type { ServiceResult } from "./errors";
import {
  cancelBooking,
  cancelMyAppointment,
  confirmBooking,
  getBooking,
  rescheduleBooking,
  rescheduleMyAppointment,
  changeBookingAtDesk,
  deskMoveOptions,
  type ConfirmBookingRequest,
} from "./bookings";

const data = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  listAppointmentServices: vi.fn(),
  findCustomerByMobile: vi.fn(),
  findCustomerById: vi.fn(),
  createCustomer: vi.fn(),
  confirmAppointmentWithConfirmation: vi.fn(),
  upsertConsent: vi.fn(),
  findStaffName: vi.fn(),
  expireHoldRow: vi.fn(),
  getBookingSettings: vi.fn(),
  listNoShowStartsAt: vi.fn(),
  listUpcomingAppointments: vi.fn(),
  rescheduleAppointmentWithChangeNotices: vi.fn(),
  cancelAppointmentWithChangeNotices: vi.fn(),
  insertAuditLog: vi.fn(),
  insertHold: vi.fn(),
  insertAppointmentService: vi.fn(),
  deleteAppointment: vi.fn(),
  expireStaleHolds: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => data);

const queueData = vi.hoisted(() => ({
  listActiveQueueEntries: vi.fn(),
  findQueueEntry: vi.fn(),
  findActiveQueueEntryByMobile: vi.fn(),
  insertQueueEntry: vi.fn(),
  insertWaitlistEntry: vi.fn(),
  findWaitlistEntry: vi.fn(),
  listWaitlistCandidates: vi.fn(),
  markWaitlistOffered: vi.fn(),
  claimWaitlistOffer: vi.fn(),
  closeWaitlistOffer: vi.fn(),
  expireStaleWaitlistOffers: vi.fn(),
  findActiveWaitlistEntry: vi.fn(),
}));

vi.mock("@/lib/data/queue", () => queueData);

const otp = vi.hoisted(() => ({ checkOtpCode: vi.fn(), consumeOtpCode: vi.fn() }));

vi.mock("@/lib/server/otp", () => otp);

const session = vi.hoisted(() => ({ requireSession: vi.fn() }));

vi.mock("@/lib/server/session", () => session);

const deposit = vi.hoisted(() => ({ depositForCustomer: vi.fn() }));

vi.mock("@/lib/server/deposit", () => deposit);

const alternatives = vi.hoisted(() => ({ alternativesForAppointment: vi.fn() }));

vi.mock("@/lib/server/appointment-alternatives", () => alternatives);

const payments = vi.hoisted(() => ({
  startPaymentForHeldAppointment: vi.fn(),
  resumePaymentForAppointment: vi.fn(),
  refundForCancellation: vi.fn(),
}));

vi.mock("@/lib/server/payments", () => payments);

const context = vi.hoisted(() => ({ loadBookingContext: vi.fn() }));

vi.mock("@/lib/server/booking-context", () => context);

const coupons = vi.hoisted(() => ({
  applyCouponToBooking: vi.fn(),
  redeemCouponAfterConfirm: vi.fn(),
}));

vi.mock("@/lib/server/coupons", () => coupons);

const availability = vi.hoisted(() => ({
  buildAvailability: vi.fn(),
  alternativesFor: vi.fn(),
}));

vi.mock("@/lib/server/availability", () => availability);

const automation = vi.hoisted(() => ({
  enqueueBookingConfirmation: vi.fn(),
  enqueueBookingChangeNotice: vi.fn(),
}));

vi.mock("@/lib/server/booking-automation", () => automation);

// offerFreedSlot (A6) queues the waitlist offer message; the queue internals are
// not under test here.
const operations = vi.hoisted(() => ({
  enqueueQueueNext: vi.fn(),
  enqueueWaitlistOffer: vi.fn(),
}));

vi.mock("@/lib/server/operations-automation", () => operations);

const NOW = new Date("2026-12-14T00:00:00.000Z");
const TOKEN = "booking-manage-token";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const GUEST_ID = "d0000000-0000-4000-8000-000000000099";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";
const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";
const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";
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
  waitlistClaimMinutes: 15,
  maxUpcomingBookingsPerMobile: 2,
  prepayRequired: false,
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
  coupons.applyCouponToBooking.mockResolvedValue({ status: "ok", data: null });
  coupons.redeemCouponAfterConfirm.mockResolvedValue(0);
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
  data.confirmAppointmentWithConfirmation.mockResolvedValue({ status: "ok", data: true });
  data.upsertConsent.mockResolvedValue({ status: "ok", data: true });
  data.findStaffName.mockResolvedValue({ status: "ok", data: "Barber A" });
  data.expireHoldRow.mockResolvedValue({ status: "ok", data: true });
  data.getBookingSettings.mockResolvedValue({ status: "ok", data: FULL_SETTINGS });
  data.listNoShowStartsAt.mockResolvedValue({ status: "ok", data: [] });
  data.listUpcomingAppointments.mockResolvedValue({ status: "ok", data: [] });
  data.rescheduleAppointmentWithChangeNotices.mockResolvedValue({ status: "ok", data: "ok" });
  data.cancelAppointmentWithChangeNotices.mockResolvedValue({ status: "ok", data: true });
  data.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  data.expireStaleHolds.mockResolvedValue({ status: "ok", data: 0 });
  queueData.expireStaleWaitlistOffers.mockResolvedValue({ status: "ok", data: 0 });
  queueData.listWaitlistCandidates.mockResolvedValue({ status: "ok", data: [] });
  queueData.markWaitlistOffered.mockResolvedValue({ status: "ok", data: true });
  otp.checkOtpCode.mockResolvedValue({ status: "ok", data: { otpId: "otp-1", maxAttempts: 5 } });
  otp.consumeOtpCode.mockResolvedValue(true);
  session.requireSession.mockResolvedValue({
    status: "ok",
    data: {
      customer: { id: CUSTOMER_ID, fullName: "Test Customer", mobile: "+919876543210" },
      token: { sub: CUSTOMER_ID },
    },
  });
  const service = { id: SERVICE_ID, pricePaise: 20000, durationMinutes: 30 };
  context.loadBookingContext.mockResolvedValue({
    status: "ok",
    data: { settings: FULL_SETTINGS, service, services: [service] },
  });
  deposit.depositForCustomer.mockResolvedValue({
    depositRequired: false,
    depositPaise: 0,
    noShowsInWindow: 0,
  });
  alternatives.alternativesForAppointment.mockResolvedValue([ALTERNATIVE]);
  payments.resumePaymentForAppointment.mockResolvedValue({ status: "ok", data: null });
  payments.startPaymentForHeldAppointment.mockResolvedValue({ status: "ok", data: null });
  payments.refundForCancellation.mockResolvedValue({
    status: "ok",
    data: { status: "none", amountPaise: 0, refundIds: [], reason: "nothing_paid" },
  });
  availability.buildAvailability.mockReturnValue({
    status: "ok",
    data: {
      service: {},
      from: "2026-12-14",
      to: "2026-12-14",
      timeZone: "Asia/Kolkata",
      barbers: [],
      anyBarber: [{ staffId: BARBER_ID, startsAt: appointment().startsAt }],
    },
  });
  availability.alternativesFor.mockReturnValue([ALTERNATIVE]);
  automation.enqueueBookingConfirmation.mockResolvedValue("enqueued");
  automation.enqueueBookingChangeNotice.mockResolvedValue({
    superseded: 0,
    customer: "enqueued",
    barber: "enqueued",
  });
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
  it("rejects a changed quote before consent, payment or confirmation", async () => {
    const service = { id: SERVICE_ID, pricePaise: 21000, durationMinutes: 30 };
    context.loadBookingContext.mockResolvedValueOnce({
      status: "ok",
      data: { service, services: [service], settings: FULL_SETTINGS },
    });
    expect(await confirmBooking(VALID, NOW)).toMatchObject({
      error: { code: "SELECTION_CHANGED", status: 409 },
    });
    expect(data.upsertConsent).not.toHaveBeenCalled();
    expect(payments.startPaymentForHeldAppointment).not.toHaveBeenCalled();
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
  });
  it("rechecks the barber's schedule without treating this hold as busy", async () => {
    withSlot(BARBER_ID, []);
    expect(await confirmBooking(VALID, NOW)).toMatchObject({
      error: { code: "SELECTION_CHANGED" },
    });
    expect(context.loadBookingContext).toHaveBeenCalledWith(
      SERVICE_ID,
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({ excludeAppointmentId: HOLD_ID }),
    );
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
  });
  it("confirms a live hold, records consents and consumes the OTP", async () => {
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(data.confirmAppointmentWithConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        appointmentId: HOLD_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW.toISOString(),
        manageUrl: expect.stringContaining("/my-bookings"),
        calendarLine: expect.stringContaining(
          `/api/v1/bookings/${HOLD_ID}/calendar.ics?token=${TOKEN}`,
        ),
      }),
    );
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
    // The transactional confirm queued A1 itself; the service must not also
    // enqueue it on the fresh-confirm path.
    expect(automation.enqueueBookingConfirmation).not.toHaveBeenCalled();
  });

  it("answers 500 and consumes no OTP when the transactional confirm fails", async () => {
    data.confirmAppointmentWithConfirmation.mockResolvedValue({ status: "error" });

    const result = await confirmBooking(VALID, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("INTERNAL_ERROR");
    expect(result.status === "error" ? result.error.status : null).toBe(500);
    // The booking transaction rolled back in the database; here the service
    // contract is that nothing after it runs: no OTP consumption, no enqueue.
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
    expect(automation.enqueueBookingConfirmation).not.toHaveBeenCalled();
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
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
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
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
  });

  it("answers a wrong manage token exactly like an unknown hold", async () => {
    const result = await confirmBooking({ ...VALID, manageToken: "wrong-token" }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("HOLD_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
    expect(otp.checkOtpCode).not.toHaveBeenCalled();
  });

  it("still succeeds when a concurrent confirm won the claim", async () => {
    data.confirmAppointmentWithConfirmation.mockResolvedValue({ status: "ok", data: false });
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
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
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

  function upcomingRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "upcoming-1",
      status: "confirmed",
      startsAt: "2026-12-15T05:00:00.000Z",
      holdExpiresAt: null,
      ...overrides,
    };
  }

  it("refuses a booking past the per-mobile upcoming limit with 409", async () => {
    data.listUpcomingAppointments.mockResolvedValue({
      status: "ok",
      data: [upcomingRow(), upcomingRow({ id: "upcoming-2" })],
    });

    const result = await confirmBooking(VALID, NOW);

    expect(result.status).toBe("error");

    if (result.status === "error") {
      expect(result.error.code).toBe("MAX_UPCOMING_BOOKINGS");
      expect(result.error.status).toBe(409);
      expect(result.error.details).toEqual({ limit: 2, upcoming: 2 });
    }

    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
  });

  it("allows the booking that exactly reaches the limit", async () => {
    data.listUpcomingAppointments.mockResolvedValue({
      status: "ok",
      data: [upcomingRow()],
    });
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.status).toBe("confirmed");
    expect(data.confirmAppointmentWithConfirmation).toHaveBeenCalledTimes(1);
  });

  it("does not count an expired hold or a started appointment against the limit", async () => {
    data.listUpcomingAppointments.mockResolvedValue({
      status: "ok",
      data: [
        upcomingRow(),
        upcomingRow({
          id: "expired-hold",
          status: "held",
          holdExpiresAt: "2026-12-13T23:00:00.000Z",
        }),
        upcomingRow({ id: "started", startsAt: "2026-12-13T23:00:00.000Z" }),
      ],
    });
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.status).toBe("confirmed");
  });

  it("looks the limit up for the verified mobile customer", async () => {
    await confirmBooking(VALID, NOW);

    expect(data.listUpcomingAppointments).toHaveBeenCalledWith(CUSTOMER_ID, NOW.toISOString());
    expect(data.confirmAppointmentWithConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        appointmentId: HOLD_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW.toISOString(),
      }),
    );
  });

  it("does not count the hold being confirmed against the limit", async () => {
    // Two rows for a limit of two: if the current hold counted, this would be
    // refused; excluding it leaves one upcoming booking.
    data.listUpcomingAppointments.mockResolvedValue({
      status: "ok",
      data: [upcomingRow({ id: HOLD_ID }), upcomingRow()],
    });
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.status).toBe("confirmed");
  });

  it("includes the A8 deposit decision in the confirmed details", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "confirmed" }),
    });
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(booking.depositRequired).toBe(true);
    expect(booking.depositPaise).toBe(10000);
  });

  const PAYMENT = {
    paymentId: PAYMENT_ID,
    appointmentId: HOLD_ID,
    status: "created" as const,
    amountPaise: 10000,
    purpose: "deposit" as const,
    providerLinkUrl: "https://fake-payments.invalid/pay/fake_plink_1",
    providerOrderId: null,
    expiresAt: "2026-12-14T00:05:00.000Z",
  };

  it("stays held and returns the payment link when a payment is due", async () => {
    payments.startPaymentForHeldAppointment.mockResolvedValue({ status: "ok", data: PAYMENT });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).toHaveBeenCalledWith("otp-1", 5, NOW);
    expect(booking.status).toBe("held");
    expect(booking.payment).toEqual(PAYMENT);
    expect(payments.startPaymentForHeldAppointment).toHaveBeenCalledWith({
      appointment: expect.objectContaining({ id: HOLD_ID }),
      customer: expect.objectContaining({ id: CUSTOMER_ID }),
      now: NOW,
    });
  });

  it("confirms immediately when no payment is due (pay at shop)", async () => {
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: appointment() })
      .mockResolvedValue({ status: "ok", data: appointment({ status: "confirmed" }) });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(data.confirmAppointmentWithConfirmation).toHaveBeenCalledTimes(1);
    expect(booking.status).toBe("confirmed");
    expect(booking.payment).toBeUndefined();
  });

  it("returns the pending payment on retry without checking a second OTP", async () => {
    payments.resumePaymentForAppointment.mockResolvedValue({ status: "ok", data: PAYMENT });

    const booking = ok(await confirmBooking(VALID, NOW));

    expect(otp.checkOtpCode).not.toHaveBeenCalled();
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
    expect(booking.status).toBe("held");
    expect(booking.payment).toEqual(PAYMENT);
  });

  it("propagates a payment failure and leaves the OTP usable", async () => {
    payments.startPaymentForHeldAppointment.mockResolvedValue({
      status: "error",
      error: {
        code: "PAYMENT_UNAVAILABLE",
        message: "Payment is temporarily unavailable.",
        status: 503,
      },
    });

    const result = await confirmBooking(VALID, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("PAYMENT_UNAVAILABLE");
    expect(data.confirmAppointmentWithConfirmation).not.toHaveBeenCalled();
    expect(otp.consumeOtpCode).not.toHaveBeenCalled();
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
    deposit.depositForCustomer.mockResolvedValue({
      depositRequired: true,
      depositPaise: 10000,
      noShowsInWindow: 2,
    });

    const booking = ok(await getBooking(HOLD_ID, TOKEN, NOW));

    expect(booking.depositRequired).toBe(true);
    expect(booking.depositPaise).toBe(10000);
    expect(deposit.depositForCustomer).toHaveBeenCalledWith(CUSTOMER_ID, NOW);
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

    expect(data.rescheduleAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        id: HOLD_ID,
        startsAt: TARGET,
        blockedUntil: "2026-12-14T05:35:00.000Z", // 30 min service + 5 min buffer
        staffId: BARBER_ID,
        durationMinutes: 30,
        pricePaise: 20000,
        nowIso: NOW.toISOString(),
        manageUrl: expect.stringContaining("/my-bookings"),
        timeZone: "Asia/Kolkata",
      }),
    );
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.reschedule", entityId: HOLD_ID }),
    );
    expect(moved.previousStartsAt).toBe("2026-12-14T04:30:00.000Z");
    expect(moved.status).toBe("confirmed");
    expect(moved.startsAt).toBe(TARGET);
    // The transactional move queued A4 and superseded the reminders itself.
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
  });

  it("answers 500 with no audit row when the transactional reschedule fails", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    data.rescheduleAppointmentWithChangeNotices.mockResolvedValue({ status: "error" });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("INTERNAL_ERROR");
    expect(data.insertAuditLog).not.toHaveBeenCalled();
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
  });

  it("excludes the appointment itself from the busy intervals", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(context.loadBookingContext).toHaveBeenCalledWith(
      SERVICE_ID,
      expect.any(Date),
      expect.any(Date),
      { excludeAppointmentId: HOLD_ID, additionalServices: [] },
    );
  });

  it("is idempotent at the target time: success with no update and no audit", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: TARGET }),
    });

    const moved = ok(await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW));

    expect(moved.startsAt).toBe(TARGET);
    expect(data.rescheduleAppointmentWithChangeNotices).not.toHaveBeenCalled();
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
    expect(data.rescheduleAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("answers a taken slot with 409 and alternatives", async () => {
    withSlot(BARBER_ID, ["2026-12-14T06:00:00.000Z"]);
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    const result = await rescheduleBooking(HOLD_ID, TOKEN, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.details : null).toEqual({
      alternatives: [ALTERNATIVE],
    });
    expect(data.rescheduleAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("maps an exclusion-constraint race to 409", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    data.rescheduleAppointmentWithChangeNotices.mockResolvedValue({
      status: "ok",
      data: "conflict",
    });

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
    data.rescheduleAppointmentWithChangeNotices.mockResolvedValue({
      status: "ok",
      data: "not_found",
    });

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

    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        id: HOLD_ID,
        nowIso: NOW.toISOString(),
        cancelReason: "customer_cancelled",
        manageUrl: expect.stringContaining("/my-bookings"),
        timeZone: "Asia/Kolkata",
      }),
    );
    expect(cancelled).toMatchObject({ id: HOLD_ID, status: "cancelled", late: false });
    expect(cancelled.freeCancellationUntil).toBe("2026-12-14T02:30:00.000Z");
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.cancel", entityId: HOLD_ID }),
    );
    // The transactional cancel queued A4 and superseded the reminders itself.
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
  });

  it("answers 500 and starts no refund when the transactional cancel fails", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    data.cancelAppointmentWithChangeNotices.mockResolvedValue({ status: "error" });

    const result = await cancelBooking(HOLD_ID, TOKEN, {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("INTERNAL_ERROR");
    expect(data.insertAuditLog).not.toHaveBeenCalled();
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
    expect(payments.refundForCancellation).not.toHaveBeenCalled();
  });

  it("still cancels after the free window but flags it late", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: "2026-12-14T01:30:00.000Z" }),
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.late).toBe(true);
    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({ cancelReason: "customer_cancelled_late" }),
    );
    // The refund service decides: it sees the closed window and refunds nothing.
    expect(payments.refundForCancellation).toHaveBeenCalledWith({
      appointmentId: HOLD_ID,
      startsAt: "2026-12-14T01:30:00.000Z",
      freeCancelHours: FULL_SETTINGS.freeCancelHours,
      now: NOW,
    });
  });

  it("reports the refund of a paid booking cancelled inside the free window", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    payments.refundForCancellation.mockResolvedValue({
      status: "ok",
      data: {
        status: "processed",
        amountPaise: 10000,
        refundIds: [PAYMENT_ID],
        reason: "free_cancel_window",
      },
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled).toMatchObject({
      status: "cancelled",
      late: false,
      refund: { status: "processed", amountPaise: 10000, refundIds: [PAYMENT_ID] },
    });
    expect(payments.refundForCancellation).toHaveBeenCalledWith(
      expect.objectContaining({ appointmentId: HOLD_ID, freeCancelHours: 2 }),
    );
  });

  it("keeps the cancel a success when the refund is only pending", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    payments.refundForCancellation.mockResolvedValue({
      status: "ok",
      data: {
        status: "pending",
        amountPaise: 10000,
        refundIds: [PAYMENT_ID],
        reason: "free_cancel_window",
      },
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.refund?.status).toBe("pending");
  });

  it("keeps the cancel a success when the refund cannot be decided", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    payments.refundForCancellation.mockResolvedValue({
      status: "error",
      error: { code: "INTERNAL_ERROR", message: "Something went wrong.", status: 500 },
    });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.refund).toBeNull();
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payments.refund_failed",
        entityTable: "appointments",
        entityId: HOLD_ID,
        actorRole: "system",
        after: expect.objectContaining({
          appointmentId: HOLD_ID,
          paymentId: null,
          errorCode: "INTERNAL_ERROR",
          retryable: true,
        }),
      }),
    );
  });

  it("audits the payment id when the refund intent could not be stored", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });
    payments.refundForCancellation.mockResolvedValue({
      status: "error",
      error: {
        code: "PAYMENT_UNAVAILABLE",
        message: "The refund could not be completed yet; it will be retried.",
        status: 503,
        details: { appointmentId: HOLD_ID, paymentId: PAYMENT_ID },
      },
    });

    await cancelBooking(HOLD_ID, TOKEN, {}, NOW);

    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payments.refund_failed",
        entityId: HOLD_ID,
        after: expect.objectContaining({
          paymentId: PAYMENT_ID,
          errorCode: "PAYMENT_UNAVAILABLE",
          retryable: true,
        }),
      }),
    );
  });

  it("keeps a customer reason when one is given", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    await cancelBooking(HOLD_ID, TOKEN, { reason: "feeling unwell" }, NOW);

    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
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
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
    // The replay re-runs the A4 cancellation notice (dedupe-safe), so a
    // crash after the cancel cannot lose the customer/barber notice.
    expect(automation.enqueueBookingChangeNotice).toHaveBeenCalledWith({
      appointmentId: HOLD_ID,
      customerId: GUEST_ID,
      change: "cancelled",
      previousStartsAt: "2026-12-14T04:30:00.000Z",
      now: NOW,
    });
  });

  it("refuses once the appointment has started", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: confirmed({ startsAt: "2026-12-13T23:00:00.000Z" }),
    });

    const result = await cancelBooking(HOLD_ID, TOKEN, {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("CANCEL_WINDOW_CLOSED");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("answers a wrong manage token exactly like an unknown booking", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed() });

    const result = await cancelBooking(HOLD_ID, "wrong-token", {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("treats a lost race where another request cancelled as success", async () => {
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: confirmed() })
      .mockResolvedValue({
        status: "ok",
        data: confirmed({ status: "cancelled", cancelledAt: NOW.toISOString() }),
      });
    data.cancelAppointmentWithChangeNotices.mockResolvedValue({ status: "ok", data: false });

    const cancelled = ok(await cancelBooking(HOLD_ID, TOKEN, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
  });
});

describe("front desk booking changes", () => {
  const owner = { role: "owner", staffId: "staff-owner" } as const;
  const desk = { role: "receptionist", staffId: "desk" } as const;
  const selection = { id: HOLD_ID, staffId: BARBER_ID, expectedStart: "2026-12-14T04:30:00.000Z" };
  const confirmed = appointment({ status: "confirmed", customerId: CUSTOMER_ID });

  beforeEach(() => data.findAppointmentById.mockResolvedValue({ status: "ok", data: confirmed }));

  it("rejects barber reads and writes before accessing the appointment", async () => {
    const actor = { role: "barber", staffId: BARBER_ID } as const;
    for (const result of [
      await deskMoveOptions(actor, selection, "2026-12-14", NOW),
      await changeBookingAtDesk(actor, selection, { kind: "cancel" }, NOW),
      await changeBookingAtDesk(actor, selection, { kind: "reschedule", startsAt: TARGET }, NOW),
    ])
      expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN" } });
    expect(data.findAppointmentById).not.toHaveBeenCalled();
  });

  it("offers slots for the original chair and snapshots, excluding the current time", async () => {
    withSlot(BARBER_ID, [selection.expectedStart, TARGET]);
    expect(ok(await deskMoveOptions(desk, selection, "2026-12-14", NOW))).toEqual([TARGET]);
    expect(availability.buildAvailability).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ staffId: BARBER_ID }),
      NOW,
      expect.objectContaining({ durationMinutes: 30 }),
    );
  });

  it("routes a move through the staff transaction without returning personal information", async () => {
    withSlot();
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: confirmed })
      .mockResolvedValue({ status: "ok", data: { ...confirmed, startsAt: TARGET } });
    expect(
      ok(await changeBookingAtDesk(desk, selection, { kind: "reschedule", startsAt: TARGET }, NOW)),
    ).toEqual({ outcome: "moved", startsAt: TARGET });
    expect(data.rescheduleAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        desk: { actorId: desk.staffId, staffId: BARBER_ID, expectedStart: selection.expectedStart },
      }),
    );
    expect(data.insertAuditLog).not.toHaveBeenCalled();
  });

  it("refuses changes to a time that has already moved", async () => {
    expect(
      await changeBookingAtDesk(
        owner,
        { ...selection, expectedStart: TARGET },
        { kind: "cancel" },
        NOW,
      ),
    ).toMatchObject({ status: "error", error: { code: "INVALID_TRANSITION" } });
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("retains the booking deadline and late-refund rules", async () => {
    const late = new Date("2026-12-14T04:00:00Z");
    expect(await deskMoveOptions(owner, selection, "2026-12-14", late)).toMatchObject({
      status: "error",
      error: { code: "RESCHEDULE_WINDOW_CLOSED" },
    });
    expect(ok(await changeBookingAtDesk(owner, selection, { kind: "cancel" }, late)).outcome).toBe(
      "cancelled_late",
    );
    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        cancelReason: "desk_cancelled_late",
        desk: expect.objectContaining({ actorId: owner.staffId }),
      }),
    );
    expect(payments.refundForCancellation).toHaveBeenCalledTimes(1);
  });
});

describe("rescheduleMyAppointment", () => {
  function owned(overrides: Record<string, unknown> = {}) {
    return appointment({ status: "confirmed", customerId: CUSTOMER_ID, ...overrides });
  }

  it("moves the signed-in customer's booking with the session actor in the audit log", async () => {
    withSlot();
    data.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: owned() })
      .mockResolvedValue({
        status: "ok",
        data: owned({ startsAt: TARGET, blockedUntil: "2026-12-14T05:35:00.000Z" }),
      });

    const moved = ok(await rescheduleMyAppointment(TOKEN, HOLD_ID, { startsAt: TARGET }, NOW));

    expect(session.requireSession).toHaveBeenCalledWith(TOKEN, NOW);
    expect(data.rescheduleAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        id: HOLD_ID,
        startsAt: TARGET,
        blockedUntil: "2026-12-14T05:35:00.000Z",
        staffId: BARBER_ID,
        durationMinutes: 30,
        pricePaise: 20000,
        nowIso: NOW.toISOString(),
        timeZone: "Asia/Kolkata",
      }),
    );
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "booking.reschedule",
        actorRole: "customer_session",
        entityId: HOLD_ID,
      }),
    );
    expect(moved.startsAt).toBe(TARGET);
    expect(moved.previousStartsAt).toBe("2026-12-14T04:30:00.000Z");
  });

  it("answers another customer's booking exactly like an unknown id", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: owned({ customerId: GUEST_ID }),
    });

    const result = await rescheduleMyAppointment(TOKEN, HOLD_ID, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
    expect(data.rescheduleAppointmentWithChangeNotices).not.toHaveBeenCalled();
    expect(data.insertAuditLog).not.toHaveBeenCalled();
  });

  it("passes an expired session through before reading the booking", async () => {
    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const result = await rescheduleMyAppointment("expired", HOLD_ID, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SESSION_INVALID");
    expect(data.findAppointmentById).not.toHaveBeenCalled();
  });

  it("refuses after the free window with RESCHEDULE_WINDOW_CLOSED", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: owned({ startsAt: "2026-12-14T01:00:00.000Z" }),
    });

    const result = await rescheduleMyAppointment(TOKEN, HOLD_ID, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("RESCHEDULE_WINDOW_CLOSED");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
    expect(data.rescheduleAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });

  it("answers a taken slot with 409 and alternatives", async () => {
    withSlot(BARBER_ID, ["2026-12-14T06:00:00.000Z"]);
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: owned() });

    const result = await rescheduleMyAppointment(TOKEN, HOLD_ID, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.details : null).toEqual({
      alternatives: [ALTERNATIVE],
    });
  });

  it("maps an exclusion-constraint race to 409", async () => {
    withSlot();
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: owned() });
    data.rescheduleAppointmentWithChangeNotices.mockResolvedValue({
      status: "ok",
      data: "conflict",
    });

    const result = await rescheduleMyAppointment(TOKEN, HOLD_ID, { startsAt: TARGET }, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SLOT_TAKEN");
    expect(result.status === "error" ? result.error.status : null).toBe(409);
  });

  it("rejects a startsAt without an offset before touching the database", async () => {
    const result = await rescheduleMyAppointment(
      TOKEN,
      HOLD_ID,
      { startsAt: "2026-12-14T05:00:00" },
      NOW,
    );

    expect(result.status === "error" ? result.error.code : null).toBe("VALIDATION_ERROR");
    expect(data.findAppointmentById).not.toHaveBeenCalled();
  });
});

describe("cancelMyAppointment", () => {
  function owned(overrides: Record<string, unknown> = {}) {
    return appointment({ status: "confirmed", customerId: CUSTOMER_ID, ...overrides });
  }

  it("cancels the signed-in customer's booking with the session actor in the audit log", async () => {
    data.findAppointmentById.mockResolvedValue({ status: "ok", data: owned() });

    const cancelled = ok(await cancelMyAppointment(TOKEN, HOLD_ID, {}, NOW));

    expect(session.requireSession).toHaveBeenCalledWith(TOKEN, NOW);
    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({
        id: HOLD_ID,
        nowIso: NOW.toISOString(),
        cancelReason: "customer_cancelled",
        timeZone: "Asia/Kolkata",
      }),
    );
    expect(automation.enqueueBookingChangeNotice).not.toHaveBeenCalled();
    expect(data.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "booking.cancel",
        actorRole: "customer_session",
        entityId: HOLD_ID,
      }),
    );
    expect(cancelled).toMatchObject({ id: HOLD_ID, status: "cancelled", late: false });
  });

  it("answers another customer's booking exactly like an unknown id", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: owned({ customerId: GUEST_ID }),
    });

    const result = await cancelMyAppointment(TOKEN, HOLD_ID, {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("BOOKING_NOT_FOUND");
    expect(result.status === "error" ? result.error.status : null).toBe(404);
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
    expect(data.insertAuditLog).not.toHaveBeenCalled();
  });

  it("passes an expired session through before reading the booking", async () => {
    session.requireSession.mockResolvedValue({
      status: "error",
      error: { code: "SESSION_INVALID", message: "Please sign in again.", status: 401 },
    });

    const result = await cancelMyAppointment("expired", HOLD_ID, {}, NOW);

    expect(result.status === "error" ? result.error.code : null).toBe("SESSION_INVALID");
    expect(data.findAppointmentById).not.toHaveBeenCalled();
  });

  it("still cancels after the free window but flags it late", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: owned({ startsAt: "2026-12-14T01:30:00.000Z" }),
    });

    const cancelled = ok(await cancelMyAppointment(TOKEN, HOLD_ID, {}, NOW));

    expect(cancelled.late).toBe(true);
    expect(data.cancelAppointmentWithChangeNotices).toHaveBeenCalledWith(
      expect.objectContaining({ cancelReason: "customer_cancelled_late" }),
    );
  });

  it("is idempotent: cancelling twice succeeds without a second update", async () => {
    data.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: owned({ status: "cancelled", cancelledAt: "2026-12-13T20:00:00.000Z" }),
    });

    const cancelled = ok(await cancelMyAppointment(TOKEN, HOLD_ID, {}, NOW));

    expect(cancelled.status).toBe("cancelled");
    expect(data.cancelAppointmentWithChangeNotices).not.toHaveBeenCalled();
  });
});
