import { beforeEach, describe, expect, it, vi } from "vitest";

const todayData = vi.hoisted(() => ({
  recordDeskReceipt: vi.fn(),
  loadTodayRows: vi.fn(),
  findQueueEntryForAdmin: vi.fn(),
  markAppointmentSource: vi.fn(),
  updateAppointmentProgress: vi.fn(),
  updateQueueEntryStatus: vi.fn(),
}));

const bookingData = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  findConfirmedBookingForCustomerAt: vi.fn(),
  attachCustomerToHold: vi.fn(),
  confirmAppointment: vi.fn(),
  createCustomer: vi.fn(),
  expireHoldRow: vi.fn(),
  findCustomerByMobile: vi.fn(),
  findStaffName: vi.fn(),
  insertAuditLog: vi.fn(),
  upsertConsent: vi.fn(),
}));

const holds = vi.hoisted(() => ({ createHold: vi.fn() }));
const bookingAutomation = vi.hoisted(() => ({ enqueueBookingConfirmation: vi.fn() }));
const queueServer = vi.hoisted(() => ({
  projectNextWalkin: vi.fn(),
  scanQueueUpdates: vi.fn(),
}));
const loyaltyServer = vi.hoisted(() => ({ recordCompletedVisit: vi.fn() }));
const catalogue = vi.hoisted(() => ({
  getServiceCatalogue: vi.fn(),
  getStaffCatalogue: vi.fn(),
}));

vi.mock("@/lib/data/admin-today", () => todayData);
vi.mock("@/lib/data/booking", () => bookingData);
vi.mock("@/lib/server/holds", () => holds);
vi.mock("@/lib/server/booking-automation", () => bookingAutomation);
vi.mock("@/lib/server/queue", () => queueServer);
vi.mock("@/lib/server/loyalty", () => loyaltyServer);
vi.mock("@/lib/server/catalogue", () => catalogue);

import { queueTicket } from "@/lib/domain/queue";

import {
  changeAppointmentStatus,
  collectPayment,
  createPhoneBooking,
  loadTodayBoard,
  manageWalkin,
  type PhoneBookingRequest,
  type TodayActor,
} from "./admin-today";

const OWNER: TodayActor = { staffId: "staff-owner", displayName: "Demo Owner", role: "owner" };
const RECEPTIONIST: TodayActor = {
  staffId: "staff-receptionist",
  displayName: "Demo Receptionist",
  role: "receptionist",
};
const BARBER: TodayActor = {
  staffId: "staff-barber",
  displayName: "Demo Barber A",
  role: "barber",
};
const OTHER_BARBER = "staff-barber-b";
const APPOINTMENT_ID = "33333333-3333-4333-8333-333333333333";
const QUEUE_ID = "44444444-4444-4444-8444-444444444444";

const NOW = new Date("2026-12-21T05:00:00.000Z"); // 10:30 in Asia/Kolkata
const SERVICE_ID = "11111111-1111-4111-8111-111111111111";
const STAFF_ID = "22222222-2222-4222-8222-222222222222";

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    status: "confirmed",
    manageTokenHash: "hash",
    holdExpiresAt: null,
    customerId: "c1",
    staffId: "staff-barber",
    startsAt: "2026-12-21T04:30:00.000Z",
    blockedUntil: "2026-12-21T05:05:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    ...overrides,
  };
}

const HOLD = {
  id: "h1",
  staffId: "staff-barber",
  startsAt: "2026-12-21T09:00:00.000Z",
  blockedUntil: "2026-12-21T09:35:00.000Z",
  expiresAt: "2026-12-21T05:05:00.000Z",
  pricePaise: 20000,
  durationMinutes: 30,
  manageToken: "raw-manage-token",
};

const ROWS = {
  appointments: [
    {
      id: APPOINTMENT_ID,
      status: "confirmed",
      source: "online",
      startsAt: "2026-12-21T04:30:00.000Z",
      blockedUntil: "2026-12-21T05:05:00.000Z",
      durationMinutes: 30,
      pricePaise: 20000,
      staffId: "staff-barber",
      customerId: "c1",
      notes: null,
      checkedInAt: null,
      startedAt: null,
      completedAt: null,
    },
    {
      id: "a2",
      status: "checked_in",
      source: "phone",
      startsAt: "2026-12-21T06:00:00.000Z",
      blockedUntil: "2026-12-21T06:35:00.000Z",
      durationMinutes: 30,
      pricePaise: 20000,
      staffId: OTHER_BARBER,
      customerId: "c2",
      notes: null,
      checkedInAt: "2026-12-21T05:55:00.000Z",
      startedAt: null,
      completedAt: null,
    },
  ],
  customers: [
    { id: "c1", fullName: "Test Customer 1", mobile: "+919538329732" },
    { id: "c2", fullName: "Test Customer 2", mobile: "+910000000012" },
  ],
  serviceLines: [{ appointmentId: APPOINTMENT_ID, serviceName: "Haircut", quantity: 1 }],
  staff: [
    { id: "staff-barber", displayName: "Demo Barber A", isBookable: true },
    { id: OTHER_BARBER, displayName: "Demo Barber B", isBookable: true },
  ],
  queue: [
    {
      id: QUEUE_ID,
      guestName: "Demo Walk-in Guest",
      guestMobile: "+910000000099",
      serviceName: "Beard trim",
      staffId: "staff-barber",
      status: "waiting",
      joinedAt: "2026-12-21T04:40:00.000Z",
      startedAt: null,
      estimatedWaitMinutes: 20,
    },
  ],
  payments: [{ appointmentId: APPOINTMENT_ID, status: "paid", balancePaise: 0 }],
};

beforeEach(() => {
  vi.clearAllMocks();

  todayData.loadTodayRows.mockResolvedValue({ status: "ok", data: ROWS });
  todayData.findQueueEntryForAdmin.mockResolvedValue({ status: "ok", data: null });
  todayData.markAppointmentSource.mockResolvedValue(true);
  todayData.updateAppointmentProgress.mockResolvedValue("ok");
  todayData.updateQueueEntryStatus.mockResolvedValue("ok");

  bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  bookingData.findConfirmedBookingForCustomerAt.mockResolvedValue({ status: "ok", data: null });
  bookingData.attachCustomerToHold.mockResolvedValue({ status: "ok", data: true });
  bookingData.confirmAppointment.mockResolvedValue({ status: "ok", data: true });
  bookingData.createCustomer.mockResolvedValue({ status: "ok", data: "c1" });
  bookingData.expireHoldRow.mockResolvedValue({ status: "ok", data: true });
  bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });
  bookingData.findStaffName.mockResolvedValue({ status: "ok", data: "Demo Barber A" });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });

  holds.createHold.mockResolvedValue({ status: "ok", data: HOLD });
  bookingAutomation.enqueueBookingConfirmation.mockResolvedValue("enqueued");
  loyaltyServer.recordCompletedVisit.mockResolvedValue({
    appointmentId: APPOINTMENT_ID,
    earn: "inserted",
    reward: "none",
    referral: "none",
  });
  queueServer.projectNextWalkin.mockResolvedValue({
    status: "ok",
    data: { entryId: QUEUE_ID, ticket: "000001", staffId: "staff-barber", waitMinutes: 5 },
  });
  queueServer.scanQueueUpdates.mockResolvedValue(undefined);

  catalogue.getServiceCatalogue.mockResolvedValue({
    status: "ok",
    data: {
      services: [
        {
          id: SERVICE_ID,
          slug: "haircut",
          name: "Haircut",
          description: null,
          category: null,
          pricePaise: 20000,
          durationMinutes: 30,
          bufferMinutes: 5,
        },
      ],
      timeZone: "Asia/Kolkata",
    },
  });
  catalogue.getStaffCatalogue.mockResolvedValue({
    status: "ok",
    data: {
      staff: [
        {
          id: STAFF_ID,
          displayName: "Demo Barber A",
          title: null,
          bio: null,
          photoUrl: null,
          serviceIds: [SERVICE_ID],
        },
      ],
    },
  });
});

describe("loadTodayBoard", () => {
  it("reads a future date for the desk but keeps the barber on today", async () => {
    const future = await loadTodayBoard(OWNER, NOW, "2026-12-23");
    expect(future).toMatchObject({
      status: "ok",
      data: { dateKey: "2026-12-23", todayKey: "2026-12-21" },
    });
    const current = await loadTodayBoard({ ...OWNER, role: "barber" }, NOW, "2026-12-23");
    expect(current).toMatchObject({ status: "ok", data: { dateKey: "2026-12-21" } });
  });

  it("reads one shop-local day and groups it per barber for the owner", async () => {
    const result = await loadTodayBoard(OWNER, NOW);

    expect(result.status).toBe("ok");
    expect(todayData.loadTodayRows).toHaveBeenCalledWith(
      "2026-12-20T18:30:00.000Z",
      "2026-12-21T18:30:00.000Z",
    );

    if (result.status !== "ok") return;

    expect(result.data.dateKey).toBe("2026-12-21");
    expect(result.data.columns.map((column) => column.staffId)).toEqual([
      "staff-barber",
      OTHER_BARBER,
    ]);
    expect(result.data.columns[0]?.appointments[0]).toMatchObject({
      id: APPOINTMENT_ID,
      customerName: "Test Customer 1",
      customerMobile: "+91 ••••• 9732",
      services: ["Haircut"],
      paymentState: "paid",
      needsAttention: true,
    });
    expect(result.data.queue[0]).toMatchObject({ ticket: queueTicket(QUEUE_ID), position: 1 });
    expect(result.data.can).toEqual({
      viewAllBarbers: true,
      phoneBooking: true,
      manageWalkins: true,
    });
  });

  it("never puts the raw mobile number on the board", async () => {
    const result = await loadTodayBoard(OWNER, NOW);

    expect(JSON.stringify(result)).not.toContain("+919538329732");
  });

  it("limits a barber to their own column and queue entries even if more rows arrive", async () => {
    const result = await loadTodayBoard(BARBER, NOW);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.data.columns).toHaveLength(1);
    expect(result.data.columns[0]?.staffId).toBe("staff-barber");
    expect(result.data.columns[0]?.appointments.map((row) => row.id)).toEqual([APPOINTMENT_ID]);
    expect(result.data.queue.every((entry) => entry.staffId === "staff-barber")).toBe(true);
    expect(result.data.queue[0]?.position).toBeNull();
    expect(result.data.can).toEqual({
      viewAllBarbers: false,
      phoneBooking: false,
      manageWalkins: false,
    });
    expect(catalogue.getServiceCatalogue).not.toHaveBeenCalled();
  });

  it("shows a barber the receipt state for their own visit", async () => {
    const result = await loadTodayBoard(BARBER, NOW);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.data.columns[0]?.appointments[0]?.paymentState).toBe("paid");
  });

  it("answers 503 when the day rows cannot be read", async () => {
    todayData.loadTodayRows.mockResolvedValue({ status: "error" });

    const result = await loadTodayBoard(OWNER, NOW);

    expect(result).toMatchObject({ status: "error", error: { status: 503 } });
  });

  it("still renders the board when the phone-booking catalogue fails", async () => {
    catalogue.getServiceCatalogue.mockResolvedValue({ status: "error" });

    const result = await loadTodayBoard(OWNER, NOW);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.data.services).toEqual([]);
    expect(result.data.catalogueAvailable).toBe(false);
  });
});

describe("changeAppointmentStatus", () => {
  it("checks a confirmed customer in and audits it", async () => {
    const result = await changeAppointmentStatus(
      RECEPTIONIST,
      { appointmentId: APPOINTMENT_ID, action: "check_in" },
      NOW,
    );

    expect(result).toEqual({
      status: "ok",
      data: { appointmentId: APPOINTMENT_ID, outcome: "updated", status: "checked_in" },
    });
    expect(todayData.updateAppointmentProgress).toHaveBeenCalledWith({
      id: APPOINTMENT_ID,
      from: ["confirmed"],
      to: "checked_in",
      nowIso: NOW.toISOString(),
      timestampColumn: "checked_in_at",
    });
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "appointment.status_change", entityId: APPOINTMENT_ID }),
    );
    expect(queueServer.scanQueueUpdates).toHaveBeenCalledWith(NOW);
  });

  it("lets the owner start a checked-in appointment", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "checked_in" }),
    });

    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "start" },
      NOW,
    );

    expect(result.status).toBe("ok");
    expect(todayData.updateAppointmentProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        from: ["checked_in"],
        to: "in_service",
        timestampColumn: "started_at",
      }),
    );
  });

  it("lets a barber act on their own chair", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "in_service" }),
    });

    const result = await changeAppointmentStatus(
      BARBER,
      { appointmentId: APPOINTMENT_ID, action: "complete" },
      NOW,
    );

    expect(result.status).toBe("ok");
    expect(todayData.updateAppointmentProgress).toHaveBeenCalledWith(
      expect.objectContaining({ to: "completed", timestampColumn: "completed_at" }),
    );
    expect(loyaltyServer.recordCompletedVisit).toHaveBeenCalledWith(APPOINTMENT_ID, NOW);
  });

  it("denies a barber another barber's appointment without writing", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ staffId: OTHER_BARBER }),
    });

    const result = await changeAppointmentStatus(
      BARBER,
      { appointmentId: APPOINTMENT_ID, action: "check_in" },
      NOW,
    );

    expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN", status: 403 } });
    expect(todayData.updateAppointmentProgress).not.toHaveBeenCalled();
  });

  it("rejects a transition the status flow does not allow", async () => {
    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "complete" },
      NOW,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "INVALID_TRANSITION", status: 409 },
    });
    expect(todayData.updateAppointmentProgress).not.toHaveBeenCalled();
  });

  it("reports a retry as already done without a second transition", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "checked_in" }),
    });

    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "check_in" },
      NOW,
    );

    expect(result).toEqual({
      status: "ok",
      data: { appointmentId: APPOINTMENT_ID, outcome: "already", status: "checked_in" },
    });
    expect(todayData.updateAppointmentProgress).not.toHaveBeenCalled();
  });

  it("refuses a no-show inside the grace window", async () => {
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({ startsAt: "2026-12-21T04:55:00.000Z" }),
    });

    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "no_show" },
      NOW,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "TOO_EARLY", status: 409, details: { notBefore: "2026-12-21T05:05:00.000Z" } },
    });
    expect(todayData.updateAppointmentProgress).not.toHaveBeenCalled();
  });

  it("marks a no-show after the grace window", async () => {
    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "no_show" },
      NOW,
    );

    expect(result.status).toBe("ok");
    expect(todayData.updateAppointmentProgress).toHaveBeenCalledWith(
      expect.objectContaining({ to: "no_show", timestampColumn: null }),
    );
  });

  it("answers a lost race with a conflict instead of a second transition", async () => {
    todayData.updateAppointmentProgress.mockResolvedValue("invalid");

    const result = await changeAppointmentStatus(
      OWNER,
      { appointmentId: APPOINTMENT_ID, action: "check_in" },
      NOW,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "INVALID_TRANSITION", status: 409 },
    });
  });

  it("answers 404 for an unknown appointment and 400 for an unknown action", async () => {
    bookingData.findAppointmentById.mockResolvedValue({ status: "ok", data: null });

    expect(
      await changeAppointmentStatus(
        OWNER,
        { appointmentId: APPOINTMENT_ID, action: "check_in" },
        NOW,
      ),
    ).toMatchObject({ status: "error", error: { code: "APPOINTMENT_NOT_FOUND", status: 404 } });

    expect(
      await changeAppointmentStatus(
        OWNER,
        { appointmentId: APPOINTMENT_ID, action: "teleport" as never },
        NOW,
      ),
    ).toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR", status: 400 } });
  });
});

describe("createPhoneBooking", () => {
  const baseRequest = {
    fullName: "Test Customer 1",
    mobile: "9538329732",
    serviceId: SERVICE_ID,
    date: "2026-12-21",
    time: "14:30",
    consentBookingMessages: false,
  };

  /**
   * A submission with its own idempotency key. The service replays a
   * successful key for the life of the process, so each test needs a fresh
   * one unless it is deliberately testing the retry.
   */
  function request(overrides: Partial<PhoneBookingRequest> = {}): PhoneBookingRequest {
    return { ...baseRequest, idempotencyKey: crypto.randomUUID(), ...overrides };
  }

  it("denies a barber before touching the booking services", async () => {
    const result = await createPhoneBooking(BARBER, request(), NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN", status: 403 } });
    expect(holds.createHold).not.toHaveBeenCalled();
    expect(bookingData.findCustomerByMobile).not.toHaveBeenCalled();
  });

  it("lets the owner take a phone booking too", async () => {
    const result = await createPhoneBooking(OWNER, request(), NOW);

    expect(result.status).toBe("ok");
  });

  it("creates one booking through the hold service and reports it", async () => {
    const result = await createPhoneBooking(RECEPTIONIST, request(), NOW);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(holds.createHold).toHaveBeenCalledWith(
      { serviceId: SERVICE_ID, startsAt: "2026-12-21T09:00:00.000Z" },
      NOW,
    );
    expect(bookingData.createCustomer).toHaveBeenCalledWith({
      fullName: "Test Customer 1",
      mobile: "+919538329732",
    });
    expect(bookingData.attachCustomerToHold).toHaveBeenCalledWith("h1", "c1");
    expect(todayData.markAppointmentSource).toHaveBeenCalledWith("h1", "phone");
    expect(bookingData.confirmAppointment).toHaveBeenCalledWith("h1", "c1", NOW.toISOString());
    expect(result.data).toMatchObject({
      appointmentId: "h1",
      staffId: "staff-barber",
      pricePaise: 20000,
      durationMinutes: 30,
      customerMobile: "+91 ••••• 9732",
    });
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.phone_create", entityId: "h1" }),
    );
  });

  it("writes consent and queues A1 only when the staff recorded an opt-in", async () => {
    await createPhoneBooking(RECEPTIONIST, request(), NOW);
    expect(bookingData.upsertConsent).not.toHaveBeenCalled();
    expect(bookingAutomation.enqueueBookingConfirmation).not.toHaveBeenCalled();

    await createPhoneBooking(RECEPTIONIST, request({ consentBookingMessages: true }), NOW);

    expect(bookingData.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "booking_messages", granted: true, source: "phone_booking" }),
    );
    expect(bookingAutomation.enqueueBookingConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ appointmentId: "h1", manageToken: "raw-manage-token" }),
    );
  });

  it("reuses an existing customer instead of creating a duplicate", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: "c1", fullName: "Test Customer 1" },
    });

    await createPhoneBooking(RECEPTIONIST, request(), NOW);

    expect(bookingData.createCustomer).not.toHaveBeenCalled();
    expect(bookingData.attachCustomerToHold).toHaveBeenCalledWith("h1", "c1");
  });

  it("passes a 409 through when the chair was taken under contention", async () => {
    holds.createHold.mockResolvedValue({
      status: "error",
      error: {
        code: "SLOT_TAKEN",
        message: "That time was just taken. Here are the latest times.",
        status: 409,
      },
    });

    const result = await createPhoneBooking(RECEPTIONIST, request(), NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "SLOT_TAKEN", status: 409 } });
    expect(bookingData.findCustomerByMobile).not.toHaveBeenCalled();
    expect(bookingData.attachCustomerToHold).not.toHaveBeenCalled();
    expect(bookingData.confirmAppointment).not.toHaveBeenCalled();
  });

  it("releases the hold when a later step fails", async () => {
    bookingData.attachCustomerToHold.mockResolvedValue({ status: "ok", data: false });

    const result = await createPhoneBooking(RECEPTIONIST, request(), NOW);

    expect(result).toMatchObject({ status: "error", error: { status: 503 } });
    expect(bookingData.expireHoldRow).toHaveBeenCalledWith("h1");
  });

  it("rejects an invalid mobile, a past time and a bad service id", async () => {
    expect(await createPhoneBooking(RECEPTIONIST, request({ mobile: "123" }), NOW)).toMatchObject({
      status: "error",
      error: { code: "VALIDATION_ERROR", status: 400 },
    });

    expect(
      await createPhoneBooking(RECEPTIONIST, request({ date: "2020-01-01", time: "10:00" }), NOW),
    ).toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR", status: 400 } });

    expect(
      await createPhoneBooking(RECEPTIONIST, request({ serviceId: "nope" }), NOW),
    ).toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR", status: 400 } });

    expect(holds.createHold).not.toHaveBeenCalled();
  });

  it("books once for a double submit with the same idempotency key", async () => {
    const submission = request();

    const first = await createPhoneBooking(RECEPTIONIST, submission, NOW);
    const second = await createPhoneBooking(RECEPTIONIST, submission, NOW);

    expect(holds.createHold).toHaveBeenCalledTimes(1);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    expect(first.status === "ok" ? first.data.appointmentId : "").toBe("h1");
    expect(second.status === "ok" ? second.data.appointmentId : "").toBe("h1");
  });

  it("shares one attempt between two concurrent submits of the same key", async () => {
    const submission = request();

    const [first, second] = await Promise.all([
      createPhoneBooking(RECEPTIONIST, submission, NOW),
      createPhoneBooking(RECEPTIONIST, submission, NOW),
    ]);

    expect(holds.createHold).toHaveBeenCalledTimes(1);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
  });

  it("returns the original booking for a retry that lands on another instance", async () => {
    bookingData.findConfirmedBookingForCustomerAt.mockResolvedValue({
      status: "ok",
      data: {
        appointmentId: "a-existing",
        staffId: "staff-barber",
        startsAt: "2026-12-21T09:00:00+00:00",
        pricePaise: 20_000,
        durationMinutes: 30,
        customer: { id: "c1", fullName: "Test Customer 1", mobile: "+919538329732" },
      },
    });

    const result = await createPhoneBooking(RECEPTIONIST, request(), NOW);

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.appointmentId : "").toBe("a-existing");
    expect(result.status === "ok" ? result.data.customerMobile : "").toBe("+91 ••••• 9732");
    expect(holds.createHold).not.toHaveBeenCalled();
    expect(bookingAutomation.enqueueBookingConfirmation).not.toHaveBeenCalled();
  });

  it("rejects a submission without a valid idempotency key", async () => {
    expect(
      await createPhoneBooking(RECEPTIONIST, request({ idempotencyKey: "not-a-uuid" }), NOW),
    ).toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR", status: 400 } });

    expect(holds.createHold).not.toHaveBeenCalled();
  });
});

describe("manageWalkin", () => {
  function entry(overrides: Record<string, unknown> = {}) {
    return {
      id: QUEUE_ID,
      guestName: "Demo Walk-in Guest",
      serviceName: "Beard trim",
      staffId: "staff-barber",
      status: "waiting",
      ...overrides,
    };
  }

  it("denies a barber", async () => {
    const result = await manageWalkin(BARBER, { action: "call_next" }, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN", status: 403 } });
    expect(todayData.updateQueueEntryStatus).not.toHaveBeenCalled();
  });

  it("calls the next waiting walk-in with the barber the engine projects", async () => {
    const result = await manageWalkin(RECEPTIONIST, { action: "call_next" }, NOW);

    expect(result).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "called", outcome: "updated" },
    });
    expect(todayData.updateQueueEntryStatus).toHaveBeenCalledWith({
      id: QUEUE_ID,
      from: ["waiting"],
      to: "called",
      nowIso: NOW.toISOString(),
      staffId: "staff-barber",
    });
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "queue.status_change", entityId: QUEUE_ID }),
    );
  });

  it("answers 409 when nobody is waiting", async () => {
    queueServer.projectNextWalkin.mockResolvedValue({ status: "ok", data: null });

    const result = await manageWalkin(RECEPTIONIST, { action: "call_next" }, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "QUEUE_EMPTY", status: 409 } });
  });

  it("starts a waiting walk-in and requires a barber when none is assigned", async () => {
    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ staffId: null }),
    });

    expect(
      await manageWalkin(RECEPTIONIST, { action: "start", entryId: QUEUE_ID }, NOW),
    ).toMatchObject({
      status: "error",
      error: { code: "VALIDATION_ERROR", status: 400 },
    });

    const result = await manageWalkin(
      RECEPTIONIST,
      { action: "start", entryId: QUEUE_ID, staffId: STAFF_ID },
      NOW,
    );

    expect(result).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "in_service", outcome: "updated" },
    });
    expect(todayData.updateQueueEntryStatus).toHaveBeenCalledWith(
      expect.objectContaining({ from: ["waiting", "called"], to: "in_service", staffId: STAFF_ID }),
    );
  });

  it("completes an in-service walk-in", async () => {
    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ status: "in_service" }),
    });

    const result = await manageWalkin(RECEPTIONIST, { action: "complete", entryId: QUEUE_ID }, NOW);

    expect(result).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "completed", outcome: "updated" },
    });
    expect(todayData.updateQueueEntryStatus).toHaveBeenCalledWith(
      expect.objectContaining({ from: ["in_service"], to: "completed" }),
    );
  });

  it("removes a waiting walk-in and marks a called one as no-show", async () => {
    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ status: "waiting" }),
    });

    const removed = await manageWalkin(RECEPTIONIST, { action: "remove", entryId: QUEUE_ID }, NOW);
    expect(removed).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "cancelled", outcome: "updated" },
    });

    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ status: "called" }),
    });
    const noShow = await manageWalkin(RECEPTIONIST, { action: "no_show", entryId: QUEUE_ID }, NOW);
    expect(noShow).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "no_show", outcome: "updated" },
    });
  });

  it("rejects an impossible move and reports a retry as already done", async () => {
    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ status: "waiting" }),
    });

    expect(await manageWalkin(OWNER, { action: "complete", entryId: QUEUE_ID }, NOW)).toMatchObject(
      {
        status: "error",
        error: { code: "QUEUE_INVALID_TRANSITION", status: 409 },
      },
    );

    todayData.findQueueEntryForAdmin.mockResolvedValue({
      status: "ok",
      data: entry({ status: "completed" }),
    });

    expect(await manageWalkin(OWNER, { action: "complete", entryId: QUEUE_ID }, NOW)).toEqual({
      status: "ok",
      data: { entryId: QUEUE_ID, status: "completed", outcome: "already" },
    });
    expect(todayData.updateQueueEntryStatus).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown entry and a conflict for a lost race", async () => {
    expect(await manageWalkin(OWNER, { action: "start", entryId: QUEUE_ID }, NOW)).toMatchObject({
      status: "error",
      error: { code: "QUEUE_ENTRY_NOT_FOUND", status: 404 },
    });

    todayData.findQueueEntryForAdmin.mockResolvedValue({ status: "ok", data: entry() });
    todayData.updateQueueEntryStatus.mockResolvedValue("invalid");

    expect(await manageWalkin(OWNER, { action: "remove", entryId: QUEUE_ID }, NOW)).toMatchObject({
      status: "error",
      error: { code: "QUEUE_INVALID_TRANSITION", status: 409 },
    });
  });
});

it("validates the method and amount before forwarding the signed-in request", async () => {
  const valid = { appointmentId: APPOINTMENT_ID, method: "upi", expectedPaise: 20000 };
  for (const invalid of [
    { method: "gateway" },
    { expectedPaise: -1 },
    { expectedPaise: 1.5 },
    { appointmentId: "bad" },
  ]) {
    expect(await collectPayment(BARBER, { ...valid, ...invalid })).toBe("invalid");
  }
  expect(todayData.recordDeskReceipt).not.toHaveBeenCalled();
  todayData.recordDeskReceipt.mockResolvedValue("recorded");
  expect(await collectPayment(BARBER, valid)).toBe("recorded");
  expect(todayData.recordDeskReceipt).toHaveBeenCalledWith(APPOINTMENT_ID, "upi", 20000);
});
