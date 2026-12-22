import { beforeEach, describe, expect, it, vi } from "vitest";

const auditData = vi.hoisted(() => ({
  loadAuditLogRows: vi.fn(),
  listAuditStaff: vi.fn(),
}));

vi.mock("@/lib/data/admin-audit", () => auditData);

import { parseAuditFilters } from "@/lib/admin/audit";

import { auditActorGroup, loadAuditPage, type AuditActor } from "./admin-audit";

const OWNER: AuditActor = { staffId: "staff-owner", displayName: "Demo Owner", role: "owner" };
const RECEPTIONIST: AuditActor = {
  staffId: "staff-desk",
  displayName: "Demo Receptionist",
  role: "receptionist",
};
const BARBER: AuditActor = { staffId: "staff-barber", displayName: "Demo Barber", role: "barber" };

const FILTERS = parseAuditFilters({});

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    actorStaffId: "d0000000-0000-4000-8000-000000000101",
    actorRole: "staff_owner",
    action: "money.expense.create",
    entityTable: "expenses",
    entityId: "e0000000-0000-4000-8000-000000000001",
    before: null,
    after: { amountPaise: 20000, category: "supplies" },
    createdAt: "2026-12-22T05:00:00.000Z",
    ...overrides,
  };
}

function staff(overrides: Record<string, unknown> = {}) {
  return {
    id: "d0000000-0000-4000-8000-000000000101",
    displayName: "Demo Owner",
    roleCode: "owner",
    ...overrides,
  };
}

function errorCode(result: { status: string; error?: { code?: string } }): string {
  return result.status === "error" ? (result.error?.code ?? "") : "ok";
}

beforeEach(() => {
  vi.clearAllMocks();
  auditData.loadAuditLogRows.mockResolvedValue({ status: "ok", data: { rows: [], total: 0 } });
  auditData.listAuditStaff.mockResolvedValue({ status: "ok", data: [] });
});

describe("loadAuditPage access", () => {
  it.each(["receptionist", "barber"] as const)("denies a %s before reading", async (role) => {
    const actor = role === "receptionist" ? RECEPTIONIST : BARBER;

    expect(errorCode(await loadAuditPage(actor, FILTERS))).toBe("FORBIDDEN");
    expect(auditData.loadAuditLogRows).not.toHaveBeenCalled();
    expect(auditData.listAuditStaff).not.toHaveBeenCalled();
  });

  it("allows the owner", async () => {
    const result = await loadAuditPage(OWNER, FILTERS);

    expect(result.status).toBe("ok");
    expect(auditData.loadAuditLogRows).toHaveBeenCalledTimes(1);
  });
});

describe("loadAuditPage filters", () => {
  it("maps the URL filters to the query, with the shop-day window", async () => {
    await loadAuditPage(
      OWNER,
      parseAuditFilters({
        actor: "owner",
        staff: "d0000000-0000-4000-8000-000000000101",
        action: "money.expense",
        entity: "expenses",
        from: "2026-12-01",
        to: "2026-12-02",
        page: "2",
      }),
    );

    expect(auditData.loadAuditLogRows).toHaveBeenCalledWith({
      startsAt: "2026-11-30T18:30:00.000Z",
      endsAt: "2026-12-02T18:30:00.000Z",
      actorRoles: ["staff_owner"],
      actorStaffId: "d0000000-0000-4000-8000-000000000101",
      actionPrefix: "money.expense",
      entityTable: "expenses",
      offset: 25,
      limit: 25,
    });
  });

  it("passes no restriction for the empty filters", async () => {
    await loadAuditPage(OWNER, FILTERS);

    expect(auditData.loadAuditLogRows).toHaveBeenCalledWith({
      startsAt: null,
      endsAt: null,
      actorRoles: [],
      actorStaffId: null,
      actionPrefix: null,
      entityTable: null,
      offset: 0,
      limit: 25,
    });
  });

  it("maps a customer actor group to every customer-driven role value", async () => {
    await loadAuditPage(OWNER, parseAuditFilters({ actor: "customer" }));

    expect(auditData.loadAuditLogRows).toHaveBeenCalledWith(
      expect.objectContaining({
        actorRoles: ["customer_session", "manage_token", "customer_claim_token"],
      }),
    );
  });
});

describe("loadAuditPage rows", () => {
  it("joins the staff name and keeps only the safe detail", async () => {
    auditData.loadAuditLogRows.mockResolvedValue({
      status: "ok",
      data: {
        rows: [
          row({
            before: { status: "confirmed", fullName: "Priya Kumar", mobile: "9876543210" },
            after: {
              status: "checked_in",
              action: "check_in",
              token: "secret-token",
              message: "Your appointment is confirmed",
            },
          }),
        ],
        total: 1,
      },
    });
    auditData.listAuditStaff.mockResolvedValue({ status: "ok", data: [staff()] });

    const result = await loadAuditPage(OWNER, FILTERS);
    const text = JSON.stringify(result);

    expect(result.status).toBe("ok");
    expect(text).not.toContain("Priya");
    expect(text).not.toContain("9876543210");
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("Your appointment");
    expect(text).not.toContain('"before"');
    expect(text).not.toContain('"after"');

    if (result.status !== "ok") {
      return;
    }

    const entry = result.data.entries[0];

    expect(entry).toBeDefined();
    expect(entry?.actorStaffName).toBe("Demo Owner");
    expect(entry?.actorGroup).toBe("owner");
    expect(entry?.details).toEqual([
      { key: "status", kind: "statusTransition", value: "checked_in", previous: "confirmed" },
      { key: "action", kind: "action", value: "check_in" },
    ]);
  });

  it("falls back to the stored actor role when the staff id no longer exists", async () => {
    auditData.loadAuditLogRows.mockResolvedValue({
      status: "ok",
      data: { rows: [row({ actorStaffId: null, actorRole: "staff_barber" })], total: 1 },
    });

    const result = await loadAuditPage(OWNER, FILTERS);

    if (result.status !== "ok") {
      throw new Error("expected ok");
    }

    expect(result.data.entries[0]).toMatchObject({
      actorGroup: "barber",
      actorStaffName: null,
    });
  });

  it("returns the staff options for the filter", async () => {
    auditData.listAuditStaff.mockResolvedValue({
      status: "ok",
      data: [staff(), staff({ id: "s2", displayName: "Demo Barber", roleCode: "barber" })],
    });

    const result = await loadAuditPage(OWNER, FILTERS);

    if (result.status !== "ok") {
      throw new Error("expected ok");
    }

    expect(result.data.staff).toEqual([
      { id: "d0000000-0000-4000-8000-000000000101", displayName: "Demo Owner", role: "owner" },
      { id: "s2", displayName: "Demo Barber", role: "barber" },
    ]);
  });

  it("computes pagination from the exact total", async () => {
    auditData.loadAuditLogRows.mockResolvedValue({
      status: "ok",
      data: { rows: [row()], total: 60 },
    });

    const result = await loadAuditPage(OWNER, parseAuditFilters({ page: "2" }));

    if (result.status !== "ok") {
      throw new Error("expected ok");
    }

    expect(result.data.pageInfo).toMatchObject({
      page: 2,
      pageCount: 3,
      from: 26,
      to: 50,
      total: 60,
      hasPrevious: true,
      hasNext: true,
    });
  });

  it("reports a failed read as unavailable, never as an empty log", async () => {
    auditData.loadAuditLogRows.mockResolvedValue({ status: "error" });

    expect(errorCode(await loadAuditPage(OWNER, FILTERS))).toBe("BOOKING_UNAVAILABLE");
  });

  it("reports a failed staff read as unavailable", async () => {
    auditData.listAuditStaff.mockResolvedValue({ status: "error" });

    expect(errorCode(await loadAuditPage(OWNER, FILTERS))).toBe("BOOKING_UNAVAILABLE");
  });
});

describe("auditActorGroup", () => {
  it("prefers the current staff role, then the stored role, then other", () => {
    expect(auditActorGroup("staff_owner", "barber")).toBe("barber");
    expect(auditActorGroup("staff_receptionist", null)).toBe("receptionist");
    expect(auditActorGroup("system", null)).toBe("system");
    expect(auditActorGroup("manage_token", null)).toBe("customer");
    expect(auditActorGroup("mystery_actor", null)).toBe("other");
    expect(auditActorGroup(null, null)).toBeNull();
  });
});
