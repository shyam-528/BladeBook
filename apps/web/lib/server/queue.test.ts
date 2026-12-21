import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashManageToken } from "./manage-token";

const bookingData = vi.hoisted(() => ({
  findPublishedService: vi.fn(),
  getBookingSettings: vi.fn(),
  listBookableStaff: vi.fn(),
  listStaffServices: vi.fn(),
  listWorkingHours: vi.fn(),
  listHolidays: vi.fn(),
  listTimeOff: vi.fn(),
  listBusyAppointments: vi.fn(),
  listAppointmentServices: vi.fn(),
  findCustomerByMobile: vi.fn(),
  createCustomer: vi.fn(),
  findAppointmentById: vi.fn(),
  confirmAppointment: vi.fn(),
  insertHold: vi.fn(),
  insertAppointmentService: vi.fn(),
  deleteAppointment: vi.fn(),
  insertAuditLog: vi.fn(),
  upsertConsent: vi.fn(),
  expireStaleHolds: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const queueData = vi.hoisted(() => ({
  listActiveQueueEntries: vi.fn(),
  findQueueEntry: vi.fn(),
  findActiveQueueEntryByMobile: vi.fn(),
  insertQueueEntry: vi.fn(),
  insertWaitlistEntry: vi.fn(),
  findActiveWaitlistEntry: vi.fn(),
  findWaitlistEntry: vi.fn(),
  listWaitlistCandidates: vi.fn(),
  markWaitlistOffered: vi.fn(),
  claimWaitlistOffer: vi.fn(),
  closeWaitlistOffer: vi.fn(),
  expireStaleWaitlistOffers: vi.fn(),
}));

vi.mock("@/lib/data/queue", () => queueData);

const automation = vi.hoisted(() => ({ enqueueBookingConfirmation: vi.fn() }));

vi.mock("@/lib/server/booking-automation", () => automation);

const operations = vi.hoisted(() => ({
  enqueueQueueNext: vi.fn(),
  enqueueWaitlistOffer: vi.fn(),
}));

vi.mock("@/lib/server/operations-automation", () => operations);

import {
  claimWaitlist,
  getQueueDisplay,
  getQueueStatus,
  joinQueue,
  joinWaitlist,
  offerFreedSlot,
  scanQueueUpdates,
} from "./queue";
import type { ServiceResult } from "./errors";

const NOW = new Date("2026-12-14T10:00:00.000Z");
const SERVICE_ID = "d0000000-0000-4000-8000-000000000021";
const BARBER_ID = "d0000000-0000-4000-8000-000000000003";
const OTHER_BARBER_ID = "d0000000-0000-4000-8000-000000000004";
const ENTRY_ID = "d0000000-0000-4000-8000-000000000050";
const WAITLIST_ID = "d0000000-0000-4000-8000-000000000060";
const HOLD_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const CLAIM_TOKEN = "waitlist-claim-token";
const QUEUE_TOKEN = "queue-access-token";

const SERVICE = {
  id: SERVICE_ID,
  slug: "haircut",
  name: "Haircut",
  pricePaise: 20000,
  durationMinutes: 30,
};

const SETTINGS = {
  timeZone: "UTC",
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

const STAFF = { id: BARBER_ID, displayName: "Barber A" };
const STAFF_B = { id: OTHER_BARBER_ID, displayName: "Barber B" };

const ENTRY = {
  id: ENTRY_ID,
  customerId: null,
  guestName: "Queue Guest",
  guestMobile: "+919876543210",
  serviceId: SERVICE_ID,
  serviceName: "Haircut",
  pricePaise: 20000,
  durationMinutes: 30,
  staffId: null,
  status: "waiting" as const,
  joinedAt: "2026-12-14T09:50:00.000Z",
  startedAt: null,
  estimatedWaitMinutes: 0,
  accessTokenHash: hashManageToken(QUEUE_TOKEN),
};

function ok<T>(result: ServiceResult<T>): T {
  if (result.status === "error") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

function errorCode(result: ServiceResult<unknown>): string | null {
  return result.status === "error" ? result.error.code : null;
}

beforeEach(() => {
  vi.clearAllMocks();

  bookingData.findPublishedService.mockResolvedValue({ status: "ok", data: SERVICE });
  bookingData.getBookingSettings.mockResolvedValue({ status: "ok", data: SETTINGS });
  bookingData.listBookableStaff.mockResolvedValue({ status: "ok", data: [STAFF] });
  bookingData.listStaffServices.mockResolvedValue({
    status: "ok",
    data: [{ staffId: BARBER_ID, serviceId: SERVICE_ID }],
  });
  bookingData.listWorkingHours.mockResolvedValue({
    status: "ok",
    data: [{ staffId: null, weekday: 1, opensAt: "09:00", closesAt: "18:00" }],
  });
  bookingData.listHolidays.mockResolvedValue({ status: "ok", data: [] });
  bookingData.listTimeOff.mockResolvedValue({ status: "ok", data: [] });
  bookingData.listBusyAppointments.mockResolvedValue({ status: "ok", data: [] });
  bookingData.listAppointmentServices.mockResolvedValue({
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
  bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });
  bookingData.createCustomer.mockResolvedValue({ status: "ok", data: CUSTOMER_ID });
  bookingData.confirmAppointment.mockResolvedValue({ status: "ok", data: true });
  bookingData.findAppointmentById.mockResolvedValue({
    status: "ok",
    data: {
      id: HOLD_ID,
      status: "held",
      manageTokenHash: "x",
      holdExpiresAt: "2026-12-14T10:15:00.000Z",
      customerId: CUSTOMER_ID,
      staffId: BARBER_ID,
      startsAt: "2026-12-14T11:00:00.000Z",
      blockedUntil: "2026-12-14T11:35:00.000Z",
      durationMinutes: 30,
      pricePaise: 20000,
      cancelledAt: null,
    },
  });
  bookingData.insertHold.mockResolvedValue({ status: "ok", id: HOLD_ID });
  bookingData.insertAppointmentService.mockResolvedValue({ status: "ok", data: true });
  bookingData.deleteAppointment.mockResolvedValue({ status: "ok", data: true });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });
  bookingData.expireStaleHolds.mockResolvedValue({ status: "ok", data: 0 });

  queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [] });
  queueData.findQueueEntry.mockResolvedValue({ status: "ok", data: ENTRY });
  queueData.findActiveQueueEntryByMobile.mockResolvedValue({ status: "ok", data: null });
  queueData.insertQueueEntry.mockResolvedValue({ status: "ok", id: ENTRY_ID });
  queueData.insertWaitlistEntry.mockResolvedValue({ status: "ok", id: WAITLIST_ID });
  queueData.findActiveWaitlistEntry.mockResolvedValue({ status: "ok", data: null });
  queueData.findWaitlistEntry.mockResolvedValue({ status: "ok", data: null });
  queueData.listWaitlistCandidates.mockResolvedValue({ status: "ok", data: [] });
  queueData.markWaitlistOffered.mockResolvedValue({ status: "ok", data: true });
  queueData.claimWaitlistOffer.mockResolvedValue({ status: "ok", data: true });
  queueData.closeWaitlistOffer.mockResolvedValue({ status: "ok", data: true });
  queueData.expireStaleWaitlistOffers.mockResolvedValue({ status: "ok", data: 0 });

  automation.enqueueBookingConfirmation.mockResolvedValue("enqueued");
  operations.enqueueQueueNext.mockResolvedValue("enqueued");
  operations.enqueueWaitlistOffer.mockResolvedValue("enqueued");
});

const OFFER = {
  id: WAITLIST_ID,
  customerId: CUSTOMER_ID,
  serviceId: SERVICE_ID,
  staffId: null,
  desiredFrom: "2026-12-14T09:00:00.000Z",
  desiredTo: "2026-12-14T18:00:00.000Z",
  status: "offered",
  offerExpiresAt: "2026-12-14T10:15:00.000Z",
  offeredAppointmentId: HOLD_ID,
  claimTokenHash: hashManageToken(CLAIM_TOKEN),
  createdAt: "2026-12-14T09:00:00.000Z",
};

describe("queue status", () => {
  it("returns the public status and a new-walk-in estimate", async () => {
    const status = ok(await getQueueStatus({ serviceRef: SERVICE_ID }, NOW));

    expect(status.open).toBe(true);
    expect(status.waitingCount).toBe(0);
    expect(status.estimatedWaitMinutes).toBe(0);
    expect(status.nowServing).toEqual([]);
    expect(status.entry).toBeNull();
  });

  it("returns a customer's position only with the matching access token", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [ENTRY] });

    const missing = await getQueueStatus({ entryId: ENTRY_ID }, NOW);
    expect(missing.status === "error" ? missing.error.status : null).toBe(401);

    const wrong = await getQueueStatus({ entryId: ENTRY_ID, accessToken: "not-the-token" }, NOW);
    expect(errorCode(wrong)).toBe("QUEUE_NOT_FOUND");

    const status = ok(await getQueueStatus({ entryId: ENTRY_ID, accessToken: QUEUE_TOKEN }, NOW));

    expect(status.entry).toEqual({
      entryId: ENTRY_ID,
      ticket: ENTRY_ID.replace(/-/g, "").slice(0, 6).toUpperCase(),
      status: "waiting",
      position: 1,
      estimatedWaitMinutes: 0,
      youAreNext: false,
      joinedAt: ENTRY.joinedAt,
      serviceName: "Haircut",
      staffId: BARBER_ID,
    });
  });

  it("returns no estimate when no service is requested instead of inventing one", async () => {
    const status = ok(await getQueueStatus({}, NOW));

    expect(status.estimatedWaitMinutes).toBeNull();
  });

  it("fails closed when a queue row has no readable service", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "error" });

    expect(errorCode(await getQueueStatus({}, NOW))).toBe("QUEUE_UNAVAILABLE");
  });
});

describe("join queue", () => {
  it("inserts a waiting guest with a server estimate and an access token", async () => {
    const joined = ok(
      await joinQueue({ service: SERVICE_ID, mobile: "+919876543210", name: "Guest" }, NOW),
    );

    expect(joined.position).toBe(1);
    expect(joined.estimatedWaitMinutes).toBe(0);
    expect(joined.ticket.length).toBe(6);
    expect(joined.accessToken.length).toBeGreaterThan(20);

    expect(queueData.insertQueueEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        guestMobile: "+919876543210",
        guestName: "Guest",
        serviceId: SERVICE_ID,
        staffId: null,
        joinedAt: NOW.toISOString(),
      }),
    );
  });

  it("uses the canonical mobile as the idempotency signal", async () => {
    queueData.findActiveQueueEntryByMobile.mockResolvedValue({ status: "ok", data: ENTRY });

    const result = await joinQueue({ service: SERVICE_ID, mobile: "+919876543210" }, NOW);

    expect(errorCode(result)).toBe("QUEUE_ALREADY_JOINED");
    expect(queueData.insertQueueEntry).not.toHaveBeenCalled();
  });

  it("still catches a concurrent duplicate after the pre-check passes", async () => {
    queueData.insertQueueEntry.mockResolvedValue({ status: "duplicate" });
    queueData.findActiveQueueEntryByMobile
      .mockResolvedValueOnce({ status: "ok", data: null })
      .mockResolvedValueOnce({ status: "ok", data: ENTRY });

    const result = await joinQueue({ service: SERVICE_ID, mobile: "+919876543210" }, NOW);

    expect(errorCode(result)).toBe("QUEUE_ALREADY_JOINED");
  });

  it("refuses a join when the shop is closed", async () => {
    bookingData.listWorkingHours.mockResolvedValue({ status: "ok", data: [] });

    const result = await joinQueue({ service: SERVICE_ID, mobile: "+919876543210" }, NOW);

    expect(errorCode(result)).toBe("QUEUE_CLOSED");
    expect(queueData.insertQueueEntry).not.toHaveBeenCalled();
  });

  it("refuses a barber who does not perform the service", async () => {
    const result = await joinQueue(
      { service: SERVICE_ID, staffId: OTHER_BARBER_ID, mobile: "+919876543210" },
      NOW,
    );

    expect(errorCode(result)).toBe("STAFF_NOT_FOUND");
  });

  it("only counts each barber's own appointments when choosing who is free", async () => {
    bookingData.listBookableStaff.mockResolvedValue({ status: "ok", data: [STAFF, STAFF_B] });
    bookingData.listStaffServices.mockResolvedValue({
      status: "ok",
      data: [
        { staffId: BARBER_ID, serviceId: SERVICE_ID },
        { staffId: OTHER_BARBER_ID, serviceId: SERVICE_ID },
      ],
    });
    bookingData.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [
        {
          staffId: BARBER_ID,
          startsAt: "2026-12-14T10:00:00.000Z",
          blockedUntil: "2026-12-14T11:00:00.000Z",
          status: "confirmed",
          holdExpiresAt: null,
        },
      ],
    });

    const joined = ok(await joinQueue({ service: SERVICE_ID, mobile: "+919876543210" }, NOW));

    // Barber A is booked until 11:00; barber B is free now, so the walk-in must
    // not be told to wait for A's appointment.
    expect(joined.estimatedWaitMinutes).toBe(0);
    expect(joined.staffId).toBe(OTHER_BARBER_ID);
  });

  it("keeps a chosen barber's own booking in the estimate", async () => {
    bookingData.listBusyAppointments.mockResolvedValue({
      status: "ok",
      data: [
        {
          staffId: BARBER_ID,
          startsAt: "2026-12-14T10:00:00.000Z",
          blockedUntil: "2026-12-14T11:00:00.000Z",
          status: "confirmed",
          holdExpiresAt: null,
        },
      ],
    });

    const joined = ok(
      await joinQueue({ service: SERVICE_ID, staffId: BARBER_ID, mobile: "+919876543210" }, NOW),
    );

    expect(joined.estimatedWaitMinutes).toBe(60);
    expect(joined.staffId).toBe(BARBER_ID);
  });

  it("persists booking-message consent only on an explicit true", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });

    const joined = ok(
      await joinQueue(
        { service: SERVICE_ID, mobile: "+919876543210", consentBookingMessages: true },
        NOW,
      ),
    );

    expect(joined.status).toBe("waiting");
    expect(bookingData.upsertConsent).toHaveBeenCalledTimes(1);
    expect(bookingData.upsertConsent).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      type: "booking_messages",
      granted: true,
      source: "queue",
      nowIso: NOW.toISOString(),
    });
    expect(bookingData.createCustomer).not.toHaveBeenCalled();
  });

  it("creates the customer when an explicit true arrives for a new mobile", async () => {
    const joined = ok(
      await joinQueue(
        {
          service: SERVICE_ID,
          mobile: "+919876543210",
          name: "Guest",
          consentBookingMessages: true,
        },
        NOW,
      ),
    );

    expect(joined.status).toBe("waiting");
    expect(bookingData.createCustomer).toHaveBeenCalledWith({
      fullName: "Guest",
      mobile: "+919876543210",
    });
    expect(bookingData.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER_ID,
        type: "booking_messages",
        granted: true,
        source: "queue",
      }),
    );
  });

  it("grants nothing on false or absent - and never downgrades existing consent", async () => {
    // Absent and explicit false both mean "no grant": the consent writer is
    // not called at all, so an existing booking_messages consent (granted via
    // a booking or preferences) cannot be downgraded by a queue join. No
    // customer row is created for a guest join either.
    for (const consentBookingMessages of [false, undefined] as const) {
      vi.clearAllMocks();
      bookingData.findPublishedService.mockResolvedValue({ status: "ok", data: SERVICE });
      bookingData.getBookingSettings.mockResolvedValue({ status: "ok", data: SETTINGS });
      bookingData.listBookableStaff.mockResolvedValue({ status: "ok", data: [STAFF] });
      bookingData.listStaffServices.mockResolvedValue({
        status: "ok",
        data: [{ staffId: BARBER_ID, serviceId: SERVICE_ID }],
      });
      bookingData.listWorkingHours.mockResolvedValue({
        status: "ok",
        data: [{ staffId: null, weekday: 1, opensAt: "09:00", closesAt: "18:00" }],
      });
      bookingData.listHolidays.mockResolvedValue({ status: "ok", data: [] });
      bookingData.listTimeOff.mockResolvedValue({ status: "ok", data: [] });
      bookingData.listBusyAppointments.mockResolvedValue({ status: "ok", data: [] });
      bookingData.findCustomerByMobile.mockResolvedValue({
        status: "ok",
        data: { id: CUSTOMER_ID, fullName: "Asha" },
      });
      bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });
      queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [] });
      queueData.findActiveQueueEntryByMobile.mockResolvedValue({ status: "ok", data: null });
      queueData.insertQueueEntry.mockResolvedValue({ status: "ok", id: ENTRY_ID });

      const joined = ok(
        await joinQueue(
          { service: SERVICE_ID, mobile: "+919876543210", consentBookingMessages },
          NOW,
        ),
      );

      expect(joined.status).toBe("waiting");
      expect(bookingData.upsertConsent).not.toHaveBeenCalled();
      expect(bookingData.createCustomer).not.toHaveBeenCalled();
    }
  });

  it("fails closed without joining when an explicit consent cannot be persisted", async () => {
    bookingData.upsertConsent.mockResolvedValue({ status: "error" });

    const result = await joinQueue(
      { service: SERVICE_ID, mobile: "+919876543210", consentBookingMessages: true },
      NOW,
    );

    expect(errorCode(result)).toBe("QUEUE_UNAVAILABLE");
    expect(queueData.insertQueueEntry).not.toHaveBeenCalled();
  });
});

describe("waitlist", () => {
  it("creates a customer for a new mobile and returns the claim token once", async () => {
    const joined = ok(
      await joinWaitlist(
        {
          service: SERVICE_ID,
          mobile: "+919876543210",
          desiredFrom: "2026-12-15T09:00:00.000Z",
          desiredTo: "2026-12-15T18:00:00.000Z",
        },
        NOW,
      ),
    );

    expect(joined.id).toBe(WAITLIST_ID);
    expect(joined.status).toBe("waiting");
    expect(joined.claimToken.length).toBeGreaterThan(20);
    expect(bookingData.createCustomer).toHaveBeenCalledWith({
      fullName: "+919876543210",
      mobile: "+919876543210",
    });
    expect(bookingData.upsertConsent).not.toHaveBeenCalled();
  });

  it("persists booking-message consent only on an explicit true", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });

    const joined = ok(
      await joinWaitlist(
        {
          service: SERVICE_ID,
          mobile: "+919876543210",
          desiredFrom: "2026-12-15T09:00:00.000Z",
          desiredTo: "2026-12-15T18:00:00.000Z",
          consentBookingMessages: true,
        },
        NOW,
      ),
    );

    expect(joined.status).toBe("waiting");
    expect(bookingData.upsertConsent).toHaveBeenCalledTimes(1);
    expect(bookingData.upsertConsent).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      type: "booking_messages",
      granted: true,
      source: "waitlist",
      nowIso: NOW.toISOString(),
    });
    expect(bookingData.createCustomer).not.toHaveBeenCalled();
  });

  it("grants nothing on false or absent waitlist joins", async () => {
    for (const consentBookingMessages of [false, undefined] as const) {
      vi.clearAllMocks();
      bookingData.findPublishedService.mockResolvedValue({ status: "ok", data: SERVICE });
      bookingData.getBookingSettings.mockResolvedValue({ status: "ok", data: SETTINGS });
      bookingData.listBookableStaff.mockResolvedValue({ status: "ok", data: [STAFF] });
      bookingData.listStaffServices.mockResolvedValue({
        status: "ok",
        data: [{ staffId: BARBER_ID, serviceId: SERVICE_ID }],
      });
      bookingData.findCustomerByMobile.mockResolvedValue({
        status: "ok",
        data: { id: CUSTOMER_ID, fullName: "Asha" },
      });
      bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });
      bookingData.createCustomer.mockResolvedValue({ status: "ok", data: CUSTOMER_ID });
      queueData.expireStaleWaitlistOffers.mockResolvedValue({ status: "ok", data: 0 });
      queueData.findActiveWaitlistEntry.mockResolvedValue({ status: "ok", data: null });
      queueData.insertWaitlistEntry.mockResolvedValue({ status: "ok", id: WAITLIST_ID });

      const joined = ok(
        await joinWaitlist(
          {
            service: SERVICE_ID,
            mobile: "+919876543210",
            desiredFrom: "2026-12-15T09:00:00.000Z",
            desiredTo: "2026-12-15T18:00:00.000Z",
            consentBookingMessages,
          },
          NOW,
        ),
      );

      expect(joined.status).toBe("waiting");
      expect(bookingData.upsertConsent).not.toHaveBeenCalled();
    }
  });

  it("refuses a second active entry for the same customer and service", async () => {
    queueData.findActiveWaitlistEntry.mockResolvedValue({ status: "ok", data: OFFER });

    const result = await joinWaitlist(
      {
        service: SERVICE_ID,
        mobile: "+919876543210",
        desiredFrom: "2026-12-15T09:00:00.000Z",
        desiredTo: "2026-12-15T18:00:00.000Z",
      },
      NOW,
    );

    expect(errorCode(result)).toBe("WAITLIST_ALREADY_JOINED");
    expect(queueData.insertWaitlistEntry).not.toHaveBeenCalled();
  });

  it("catches a concurrent duplicate join when the pre-check saw nothing", async () => {
    // Two joins race: this one passes the select, then loses the unique index.
    queueData.insertWaitlistEntry.mockResolvedValue({ status: "duplicate" });
    queueData.findActiveWaitlistEntry
      .mockResolvedValueOnce({ status: "ok", data: null })
      .mockResolvedValueOnce({ status: "ok", data: OFFER });

    const result = await joinWaitlist(
      {
        service: SERVICE_ID,
        mobile: "+919876543210",
        desiredFrom: "2026-12-15T09:00:00.000Z",
        desiredTo: "2026-12-15T18:00:00.000Z",
      },
      NOW,
    );

    expect(errorCode(result)).toBe("WAITLIST_ALREADY_JOINED");
    expect(queueData.insertWaitlistEntry).toHaveBeenCalledTimes(1);
  });

  it("rejects a desired window that is already in the past", async () => {
    const result = await joinWaitlist(
      {
        service: SERVICE_ID,
        mobile: "+919876543210",
        desiredFrom: "2026-12-14T09:00:00.000Z",
        desiredTo: "2026-12-14T18:00:00.000Z",
      },
      NOW,
    );

    expect(errorCode(result)).toBe("VALIDATION_ERROR");
  });

  const HOLD_ROW = {
    id: HOLD_ID,
    status: "held",
    manageTokenHash: "x",
    holdExpiresAt: "2026-12-14T10:15:00.000Z",
    customerId: CUSTOMER_ID,
    staffId: BARBER_ID,
    startsAt: "2026-12-14T11:00:00.000Z",
    blockedUntil: "2026-12-14T11:35:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
  };

  it("claims an open offer and writes the manage token with the confirmation", async () => {
    queueData.findWaitlistEntry.mockResolvedValue({ status: "ok", data: OFFER });

    const claimed = ok(await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW));

    expect(claimed.status).toBe("claimed");
    expect(claimed.appointment.id).toBe(HOLD_ID);
    expect(claimed.manageToken.length).toBeGreaterThan(20);
    expect(bookingData.confirmAppointment).toHaveBeenCalledWith(
      HOLD_ID,
      CUSTOMER_ID,
      NOW.toISOString(),
      hashManageToken(claimed.manageToken),
    );
  });

  it("replays the claimed booking with the same manage token on retry", async () => {
    queueData.findWaitlistEntry
      .mockResolvedValueOnce({ status: "ok", data: OFFER })
      .mockResolvedValue({
        status: "ok",
        data: { ...OFFER, status: "claimed", offerExpiresAt: null },
      });
    bookingData.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: HOLD_ROW })
      .mockResolvedValue({
        status: "ok",
        data: { ...HOLD_ROW, status: "confirmed", holdExpiresAt: null },
      });

    const first = ok(await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW));
    const second = ok(await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW));

    expect(second.appointment).toEqual(first.appointment);
    expect(second.manageToken).toBe(first.manageToken);
    expect(bookingData.confirmAppointment).toHaveBeenCalledTimes(1);
  });

  it("recovers the winner's booking when two claims race", async () => {
    queueData.findWaitlistEntry
      .mockResolvedValueOnce({ status: "ok", data: OFFER })
      .mockResolvedValueOnce({ status: "ok", data: OFFER })
      .mockResolvedValueOnce({
        status: "ok",
        data: { ...OFFER, status: "claimed", offerExpiresAt: null },
      });
    queueData.claimWaitlistOffer
      .mockResolvedValueOnce({ status: "ok", data: true })
      .mockResolvedValueOnce({ status: "ok", data: false });
    bookingData.findAppointmentById
      .mockResolvedValueOnce({ status: "ok", data: HOLD_ROW })
      .mockResolvedValue({
        status: "ok",
        data: { ...HOLD_ROW, status: "confirmed", holdExpiresAt: null },
      });

    const first = await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW);
    const second = await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW);

    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");

    if (first.status === "ok" && second.status === "ok") {
      expect(second.data.appointment.id).toBe(first.data.appointment.id);
      expect(second.data.manageToken).toBe(first.data.manageToken);
    }

    expect(bookingData.confirmAppointment).toHaveBeenCalledTimes(1);
  });

  it("finishes a claim that was marked claimed but never confirmed", async () => {
    queueData.findWaitlistEntry.mockResolvedValue({
      status: "ok",
      data: { ...OFFER, status: "claimed", offerExpiresAt: null },
    });

    const claimed = ok(await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW));

    expect(claimed.appointment.id).toBe(HOLD_ID);
    expect(bookingData.confirmAppointment).toHaveBeenCalledTimes(1);
  });

  it("answers 410 when a claimed hold has already expired", async () => {
    queueData.findWaitlistEntry.mockResolvedValue({
      status: "ok",
      data: { ...OFFER, status: "claimed", offerExpiresAt: null },
    });
    bookingData.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: { ...HOLD_ROW, holdExpiresAt: "2026-12-14T09:00:00.000Z" },
    });

    const result = await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW);

    expect(errorCode(result)).toBe("WAITLIST_OFFER_EXPIRED");
    expect(queueData.closeWaitlistOffer).toHaveBeenCalledWith(WAITLIST_ID);
    expect(bookingData.confirmAppointment).not.toHaveBeenCalled();
  });

  it("rejects an expired offer without confirming anything", async () => {
    queueData.findWaitlistEntry.mockResolvedValue({
      status: "ok",
      data: { ...OFFER, offerExpiresAt: "2026-12-14T09:00:00.000Z" },
    });

    const result = await claimWaitlist(WAITLIST_ID, CLAIM_TOKEN, NOW);

    expect(errorCode(result)).toBe("WAITLIST_OFFER_EXPIRED");
    expect(bookingData.confirmAppointment).not.toHaveBeenCalled();
  });

  it("does not reveal a waitlist row without the matching token", async () => {
    queueData.findWaitlistEntry.mockResolvedValue({ status: "ok", data: OFFER });

    const result = await claimWaitlist(WAITLIST_ID, "wrong-token", NOW);

    expect(errorCode(result)).toBe("WAITLIST_NOT_FOUND");
  });
});

describe("offer freed slot (A6)", () => {
  it("creates a hold for the next matching customer and marks it offered", async () => {
    queueData.listWaitlistCandidates.mockResolvedValue({
      status: "ok",
      data: [OFFER],
    });

    await offerFreedSlot({
      appointmentId: HOLD_ID,
      freedStartsAt: "2026-12-14T11:00:00.000Z",
      freedStaffId: BARBER_ID,
      now: NOW,
    });

    expect(bookingData.insertHold).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER_ID,
        staffId: BARBER_ID,
        startsAt: "2026-12-14T11:00:00.000Z",
        durationMinutes: 30,
        pricePaise: 20000,
        holdExpiresAt: "2026-12-14T10:15:00.000Z",
      }),
    );
    expect(queueData.markWaitlistOffered).toHaveBeenCalledWith({
      id: WAITLIST_ID,
      appointmentId: HOLD_ID,
      expiresAt: "2026-12-14T10:15:00.000Z",
    });
    // A6: exactly one offer message for the hold that was just made.
    expect(operations.enqueueWaitlistOffer).toHaveBeenCalledTimes(1);
    expect(operations.enqueueWaitlistOffer).toHaveBeenCalledWith({
      waitlistId: WAITLIST_ID,
      customerId: CUSTOMER_ID,
      offeredAppointmentId: HOLD_ID,
      startsAt: "2026-12-14T11:00:00.000Z",
      claimExpiresAt: "2026-12-14T10:15:00.000Z",
      claimMinutes: 15,
      now: NOW,
    });
  });

  it("sends no offer when nobody is waiting", async () => {
    await offerFreedSlot({
      appointmentId: HOLD_ID,
      freedStartsAt: "2026-12-14T11:00:00.000Z",
      freedStaffId: BARBER_ID,
      now: NOW,
    });

    expect(queueData.markWaitlistOffered).not.toHaveBeenCalled();
    expect(operations.enqueueWaitlistOffer).not.toHaveBeenCalled();
  });

  it("tries the next candidate when the slot is already taken", async () => {
    bookingData.insertHold.mockResolvedValueOnce({ status: "conflict" });
    queueData.listWaitlistCandidates.mockResolvedValue({
      status: "ok",
      data: [OFFER, { ...OFFER, id: "d0000000-0000-4000-8000-000000000061" }],
    });

    await offerFreedSlot({
      appointmentId: HOLD_ID,
      freedStartsAt: "2026-12-14T11:00:00.000Z",
      freedStaffId: BARBER_ID,
      now: NOW,
    });

    expect(bookingData.insertHold).toHaveBeenCalledTimes(2);
    expect(queueData.markWaitlistOffered).toHaveBeenCalledTimes(1);
    expect(operations.enqueueWaitlistOffer).toHaveBeenCalledTimes(1);
  });
});

describe("queue update scan (A9)", () => {
  const AHEAD_ID = "d0000000-0000-4000-8000-000000000051";
  const NEXT_ID = "d0000000-0000-4000-8000-000000000052";

  const AHEAD = {
    ...ENTRY,
    id: AHEAD_ID,
    status: "in_service" as const,
    joinedAt: "2026-12-14T09:30:00.000Z",
    startedAt: "2026-12-14T09:35:00.000Z",
  };
  const NEXT = {
    ...ENTRY,
    id: NEXT_ID,
    status: "waiting" as const,
    joinedAt: "2026-12-14T09:40:00.000Z",
  };

  it("queues one message when exactly one person is ahead", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [AHEAD, NEXT] });
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });

    const summary = await scanQueueUpdates(NOW);

    expect(summary).toMatchObject({ due: 1, enqueued: 1, skipped: 0 });
    expect(operations.enqueueQueueNext).toHaveBeenCalledTimes(1);
    expect(operations.enqueueQueueNext).toHaveBeenCalledWith({
      entryId: NEXT_ID,
      aheadEntryId: AHEAD_ID,
      customerId: CUSTOMER_ID,
      ticket: NEXT_ID.replace(/-/g, "").slice(0, 6).toUpperCase(),
      position: 2,
      now: NOW,
    });
  });

  it("is idempotent: the same position advance is a duplicate, not a second row", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [AHEAD, NEXT] });
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });
    operations.enqueueQueueNext
      .mockResolvedValueOnce("enqueued")
      .mockResolvedValueOnce("duplicate");

    const first = await scanQueueUpdates(NOW);
    const second = await scanQueueUpdates(NOW);

    expect(first.enqueued).toBe(1);
    expect(second).toMatchObject({ enqueued: 0, duplicates: 1 });
    const calls = operations.enqueueQueueNext.mock.calls.map((call) => call[0]);

    expect(calls[0]).toEqual(calls[1]);
  });

  it("does not message an entry with two people ahead", async () => {
    const SECOND_AHEAD = {
      ...ENTRY,
      id: "d0000000-0000-4000-8000-000000000053",
      status: "in_service" as const,
      joinedAt: "2026-12-14T09:35:00.000Z",
      startedAt: "2026-12-14T09:36:00.000Z",
    };
    queueData.listActiveQueueEntries.mockResolvedValue({
      status: "ok",
      data: [AHEAD, SECOND_AHEAD, NEXT],
    });
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });

    await scanQueueUpdates(NOW);

    const entryIds = operations.enqueueQueueNext.mock.calls.map(
      (call) => (call[0] as { entryId: string }).entryId,
    );

    expect(entryIds).not.toContain(NEXT_ID);
  });

  it("counts a walk-in with no customer row as skipped, not messaged", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [AHEAD, NEXT] });
    // No customer row for this mobile: there is no stored consent basis.
    bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });

    const summary = await scanQueueUpdates(NOW);

    expect(summary).toMatchObject({ due: 1, enqueued: 0, skipped: 1 });
    expect(operations.enqueueQueueNext).not.toHaveBeenCalled();
  });
});

describe("queue display", () => {
  it("returns ticket numbers and never personal data", async () => {
    queueData.listActiveQueueEntries.mockResolvedValue({ status: "ok", data: [ENTRY] });

    const display = ok(await getQueueDisplay(SERVICE_ID, NOW));
    const serialized = JSON.stringify(display);

    expect(display.nextTickets).toHaveLength(1);
    expect(serialized).not.toContain("Queue Guest");
    expect(serialized).not.toContain("9876543210");
    expect(serialized).not.toContain("guestMobile");
    expect(serialized).not.toContain("serviceName");
    expect(serialized).not.toContain("pricePaise");
  });
});
