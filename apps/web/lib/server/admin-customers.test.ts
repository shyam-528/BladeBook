import { beforeEach, describe, expect, it, vi } from "vitest";

const customersData = vi.hoisted(() => ({
  searchCustomerRows: vi.fn(),
  findCustomerDetailRow: vi.fn(),
  findCustomerMobile: vi.fn(),
  findCustomerNote: vi.fn(),
  updateCustomerNotes: vi.fn(),
}));
const bookingData = vi.hoisted(() => ({ insertAuditLog: vi.fn() }));

vi.mock("@/lib/data/admin-customers", () => customersData);
vi.mock("@/lib/data/booking", () => bookingData);

import {
  loadCustomerDetail,
  loadCustomersList,
  revealCustomerMobile,
  saveCustomerNotes,
  type CustomersActor,
} from "./admin-customers";

const OWNER: CustomersActor = { staffId: "staff-owner", displayName: "Owner", role: "owner" };
const RECEPTIONIST: CustomersActor = {
  staffId: "staff-receptionist",
  displayName: "Receptionist",
  role: "receptionist",
};
const BARBER: CustomersActor = { staffId: "staff-barber", displayName: "Barber", role: "barber" };

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-21T05:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  customersData.searchCustomerRows.mockResolvedValue({
    status: "ok",
    data: { rows: [], total: 0 },
  });
  customersData.findCustomerDetailRow.mockResolvedValue({ status: "ok", data: null });
  customersData.findCustomerMobile.mockResolvedValue({ status: "ok", data: null });
  customersData.findCustomerNote.mockResolvedValue({ status: "ok", data: null });
  customersData.updateCustomerNotes.mockResolvedValue({ status: "ok", data: true });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
});

describe("loadCustomersList permission matrix", () => {
  const rows = {
    status: "ok" as const,
    data: {
      total: 1,
      rows: [
        {
          id: CUSTOMER_ID,
          fullName: "Test Customer",
          mobile: "+919876543210",
          upcomingCount: 1,
          lastVisitAt: "2026-12-10T05:00:00.000Z",
          noShowCount: 2,
          consents: [{ type: "booking_messages", granted: true }],
        },
      ],
    },
  };

  it("lets the owner browse and masks every mobile", async () => {
    customersData.searchCustomerRows.mockResolvedValue(rows);

    const result = await loadCustomersList(OWNER, { query: "Test" }, NOW);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.rows[0]).toMatchObject({
        fullName: "Test Customer",
        mobileMasked: "+91 ••••• 3210",
        upcomingCount: 1,
        noShowCount: 2,
        consent: { booking: true, marketing: false },
      });
      expect(result.data.canRevealMobile).toBe(true);
      expect(result.data.canEditNotes).toBe(true);
      expect(result.data.pageInfo).toMatchObject({ total: 1, from: 1, to: 1 });
    }

    expect(customersData.searchCustomerRows).toHaveBeenCalledWith({
      filter: "full_name.ilike.%Test%",
      from: 0,
      to: 19,
      nowIso: NOW.toISOString(),
    });
  });

  it("lets the receptionist browse without editing notes", async () => {
    const result = await loadCustomersList(RECEPTIONIST, {}, NOW);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.canRevealMobile).toBe(true);
      expect(result.data.canEditNotes).toBe(false);
    }
  });

  it("denies the barber before any read", async () => {
    const result = await loadCustomersList(BARBER, {}, NOW);

    expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN" } });
    expect(customersData.searchCustomerRows).not.toHaveBeenCalled();
  });

  it("matches nothing for an unsearchable query without a database read", async () => {
    const result = await loadCustomersList(OWNER, { query: "%%%" }, NOW);

    expect(result).toMatchObject({
      status: "ok",
      data: { rows: [], query: "%%%", pageInfo: { total: 0 } },
    });
    expect(customersData.searchCustomerRows).not.toHaveBeenCalled();
  });

  it("maps a database failure to an unavailable error", async () => {
    customersData.searchCustomerRows.mockResolvedValue({ status: "error" });

    await expect(loadCustomersList(OWNER, {}, NOW)).resolves.toMatchObject({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE" },
    });
  });
});

describe("loadCustomerDetail", () => {
  const detail = {
    id: CUSTOMER_ID,
    fullName: "Test Customer",
    mobile: "+919876543210",
    notes: "Low fade",
    createdAt: "2026-01-01T00:00:00.000Z",
    upcoming: [
      {
        id: "a1",
        status: "confirmed",
        startsAt: "2026-12-22T05:00:00.000Z",
        pricePaise: 20000,
        staffName: "Demo Barber A",
        services: ["Haircut"],
      },
    ],
    history: [
      {
        id: "a2",
        status: "no_show",
        startsAt: "2026-12-01T05:00:00.000Z",
        pricePaise: 12000,
        staffName: null,
        services: [],
      },
    ],
    consents: [
      {
        type: "booking_messages",
        granted: true,
        grantedAt: "2026-11-01T00:00:00.000Z",
        revokedAt: null,
      },
      {
        type: "marketing_messages",
        granted: false,
        grantedAt: "2026-10-01T00:00:00.000Z",
        revokedAt: "2026-11-15T00:00:00.000Z",
      },
    ],
    noShowCount: 1,
    lastVisitAt: "2026-12-10T05:00:00.000Z",
    totalVisits: 4,
  };

  it("renders the detail with a masked mobile, consent timestamps and counts", async () => {
    customersData.findCustomerDetailRow.mockResolvedValue({ status: "ok", data: detail });

    const result = await loadCustomerDetail(OWNER, CUSTOMER_ID, NOW);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.mobileMasked).toBe("+91 ••••• 3210");
      expect(JSON.stringify(result.data)).not.toContain("+919876543210");
      expect(result.data.noShowCount).toBe(1);
      expect(result.data.totalVisits).toBe(4);
      expect(result.data.lastVisitAt).toBe("2026-12-10T05:00:00.000Z");
      expect(result.data.consent).toEqual({
        booking: { granted: true, grantedAt: "2026-11-01T00:00:00.000Z", revokedAt: null },
        marketing: {
          granted: false,
          grantedAt: "2026-10-01T00:00:00.000Z",
          revokedAt: "2026-11-15T00:00:00.000Z",
        },
      });
      expect(result.data.canEditNotes).toBe(true);
      expect(result.data.upcoming).toHaveLength(1);
      expect(result.data.history).toHaveLength(1);
    }
  });

  it("gives the receptionist a read-only view", async () => {
    customersData.findCustomerDetailRow.mockResolvedValue({ status: "ok", data: detail });

    const result = await loadCustomerDetail(RECEPTIONIST, CUSTOMER_ID, NOW);

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data.canRevealMobile).toBe(true);
      expect(result.data.canEditNotes).toBe(false);
    }
  });

  it("denies the barber before any read", async () => {
    await expect(loadCustomerDetail(BARBER, CUSTOMER_ID, NOW)).resolves.toMatchObject({
      status: "error",
      error: { code: "FORBIDDEN" },
    });
    expect(customersData.findCustomerDetailRow).not.toHaveBeenCalled();
  });

  it("treats an invalid id and a hidden customer as not found", async () => {
    await expect(loadCustomerDetail(OWNER, "not-a-uuid", NOW)).resolves.toMatchObject({
      status: "error",
      error: { code: "NOT_FOUND" },
    });
    expect(customersData.findCustomerDetailRow).not.toHaveBeenCalled();

    await expect(loadCustomerDetail(OWNER, CUSTOMER_ID, NOW)).resolves.toMatchObject({
      status: "error",
      error: { code: "NOT_FOUND" },
    });
  });
});

describe("revealCustomerMobile", () => {
  it("returns the number only after writing the audit row", async () => {
    customersData.findCustomerMobile.mockResolvedValue({
      status: "ok",
      data: { fullName: "Test Customer", mobile: "+919876543210" },
    });

    await expect(revealCustomerMobile(OWNER, CUSTOMER_ID)).resolves.toEqual({
      status: "ok",
      data: { mobile: "+919876543210" },
    });
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith({
      action: "customer.mobile_reveal",
      entityTable: "customers",
      entityId: CUSTOMER_ID,
      actorRole: "staff_owner",
      actorStaffId: "staff-owner",
      after: { staffId: "staff-owner" },
    });
  });

  it("allows the receptionist and denies the barber", async () => {
    customersData.findCustomerMobile.mockResolvedValue({
      status: "ok",
      data: { fullName: "Test Customer", mobile: "+919876543210" },
    });

    await expect(revealCustomerMobile(RECEPTIONIST, CUSTOMER_ID)).resolves.toMatchObject({
      status: "ok",
    });

    await expect(revealCustomerMobile(BARBER, CUSTOMER_ID)).resolves.toMatchObject({
      status: "error",
      error: { code: "FORBIDDEN" },
    });
    expect(customersData.findCustomerMobile).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the audit row cannot be written", async () => {
    customersData.findCustomerMobile.mockResolvedValue({
      status: "ok",
      data: { fullName: "Test Customer", mobile: "+919876543210" },
    });
    bookingData.insertAuditLog.mockResolvedValue({ status: "error" });

    await expect(revealCustomerMobile(OWNER, CUSTOMER_ID)).resolves.toMatchObject({
      status: "error",
    });
  });

  it("does not reveal a hidden customer", async () => {
    await expect(revealCustomerMobile(OWNER, CUSTOMER_ID)).resolves.toMatchObject({
      status: "error",
      error: { code: "NOT_FOUND" },
    });
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });
});

describe("saveCustomerNotes", () => {
  it("saves the owner's note and audits lengths, not the note text", async () => {
    customersData.findCustomerNote.mockResolvedValue({
      status: "ok",
      data: { notes: "Short" },
    });

    await expect(
      saveCustomerNotes(OWNER, { customerId: CUSTOMER_ID, notes: "  Low fade  " }),
    ).resolves.toEqual({ status: "ok", data: { notes: "Low fade" } });

    expect(customersData.updateCustomerNotes).toHaveBeenCalledWith(CUSTOMER_ID, "Low fade");
    expect(bookingData.insertAuditLog).toHaveBeenCalledWith({
      action: "customer.notes_update",
      entityTable: "customers",
      entityId: CUSTOMER_ID,
      actorRole: "staff_owner",
      actorStaffId: "staff-owner",
      before: { notesLength: 5 },
      after: { notesLength: 8 },
    });
    expect(JSON.stringify(bookingData.insertAuditLog.mock.calls)).not.toContain("Low fade");
  });

  it("clears an empty note to null", async () => {
    customersData.findCustomerNote.mockResolvedValue({
      status: "ok",
      data: { notes: "Old" },
    });

    await expect(
      saveCustomerNotes(OWNER, { customerId: CUSTOMER_ID, notes: "   " }),
    ).resolves.toEqual({ status: "ok", data: { notes: null } });
    expect(customersData.updateCustomerNotes).toHaveBeenCalledWith(CUSTOMER_ID, null);
  });

  it("denies the receptionist and the barber before any write", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      await expect(
        saveCustomerNotes(actor, { customerId: CUSTOMER_ID, notes: "Low fade" }),
      ).resolves.toMatchObject({ status: "error", error: { code: "FORBIDDEN" } });
    }

    expect(customersData.updateCustomerNotes).not.toHaveBeenCalled();
  });

  it("rejects an over-long note and a missing customer", async () => {
    await expect(
      saveCustomerNotes(OWNER, { customerId: CUSTOMER_ID, notes: "x".repeat(2001) }),
    ).resolves.toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR" } });

    await expect(
      saveCustomerNotes(OWNER, { customerId: CUSTOMER_ID, notes: "Low fade" }),
    ).resolves.toMatchObject({ status: "error", error: { code: "NOT_FOUND" } });
  });

  it("reports a row the database did not update", async () => {
    customersData.findCustomerNote.mockResolvedValue({ status: "ok", data: { notes: null } });
    customersData.updateCustomerNotes.mockResolvedValue({ status: "ok", data: false });

    await expect(
      saveCustomerNotes(OWNER, { customerId: CUSTOMER_ID, notes: "Low fade" }),
    ).resolves.toMatchObject({ status: "error", error: { code: "NOT_FOUND" } });
  });
});
