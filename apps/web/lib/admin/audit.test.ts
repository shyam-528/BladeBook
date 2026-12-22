import { describe, expect, it } from "vitest";

import {
  AUDIT_PAGE_SIZE,
  auditDetails,
  auditListHref,
  auditPageInfo,
  auditWindow,
  hasAuditFilters,
  isAuditStaffId,
  parseAuditFilters,
  parseAuditPage,
} from "./audit";

const EMPTY = {
  actor: "",
  staffId: "",
  action: "",
  entity: "",
  from: "",
  to: "",
  page: 1,
  rangeProblem: null,
} as const;

describe("parseAuditFilters", () => {
  it("defaults to every row on page 1", () => {
    expect(parseAuditFilters({})).toEqual(EMPTY);
  });

  it("accepts every valid filter", () => {
    expect(
      parseAuditFilters({
        actor: "owner",
        staff: "d0000000-0000-4000-8000-000000000101",
        action: "money.expense",
        entity: "expenses",
        from: "2026-12-01",
        to: "2026-12-22",
        page: "3",
      }),
    ).toEqual({
      actor: "owner",
      staffId: "d0000000-0000-4000-8000-000000000101",
      action: "money.expense",
      entity: "expenses",
      from: "2026-12-01",
      to: "2026-12-22",
      page: 3,
      rangeProblem: null,
    });
  });

  it("drops invalid values instead of guessing", () => {
    expect(
      parseAuditFilters({
        actor: "manager",
        staff: "not-a-uuid",
        action: "money; drop table",
        entity: "Expenses!",
        from: "2026-02-30",
        to: "yesterday",
        page: "-2",
      }),
    ).toEqual(EMPTY);
  });

  it("normalises case and keeps the first of a repeated parameter", () => {
    const parsed = parseAuditFilters({
      actor: ["OWNER", "barber"],
      action: ["Money.Expense", "other"],
      entity: ["EXPENSES", "staff"],
    });

    expect(parsed.actor).toBe("owner");
    expect(parsed.action).toBe("money.expense");
    expect(parsed.entity).toBe("expenses");
  });

  it("reports an inverted date range without applying it", () => {
    const parsed = parseAuditFilters({ from: "2026-12-22", to: "2026-12-01" });

    expect(parsed.rangeProblem).toBe("order");
    expect(auditWindow(parsed)).toEqual({ startsAt: null, endsAt: null });
  });

  it("validates the staff id shape", () => {
    expect(isAuditStaffId("d0000000-0000-4000-8000-000000000101")).toBe(true);
    expect(isAuditStaffId("d0000000")).toBe(false);
  });
});

describe("parseAuditPage", () => {
  it("keeps a valid page and rejects everything else", () => {
    expect(parseAuditPage("12")).toBe(12);
    expect(parseAuditPage("0")).toBe(1);
    expect(parseAuditPage("999999")).toBe(1);
    expect(parseAuditPage("abc")).toBe(1);
    expect(parseAuditPage(undefined)).toBe(1);
  });
});

describe("hasAuditFilters", () => {
  it("is false only for the empty filter set", () => {
    expect(hasAuditFilters(parseAuditFilters({}))).toBe(false);
    expect(hasAuditFilters(parseAuditFilters({ actor: "barber" }))).toBe(true);
    expect(hasAuditFilters(parseAuditFilters({ page: "2" }))).toBe(false);
  });
});

describe("auditWindow", () => {
  it("turns shop days into exact UTC instants (Asia/Kolkata)", () => {
    expect(auditWindow(parseAuditFilters({ from: "2026-12-01", to: "2026-12-02" }))).toEqual({
      startsAt: "2026-11-30T18:30:00.000Z",
      endsAt: "2026-12-02T18:30:00.000Z",
    });
  });

  it("supports an open start or end", () => {
    expect(auditWindow(parseAuditFilters({ from: "2026-12-01" }))).toEqual({
      startsAt: "2026-11-30T18:30:00.000Z",
      endsAt: null,
    });
    expect(auditWindow(parseAuditFilters({ to: "2026-12-01" }))).toEqual({
      startsAt: null,
      endsAt: "2026-12-01T18:30:00.000Z",
    });
  });
});

describe("auditListHref", () => {
  it("keeps the filters and drops page 1", () => {
    const filters = parseAuditFilters({ actor: "owner", action: "money.expense", page: "2" });

    expect(auditListHref(filters, 1)).toBe("/admin/audit?actor=owner&action=money.expense");
    expect(auditListHref(filters, 3)).toBe(
      "/admin/audit?actor=owner&action=money.expense&page=3",
    );
    expect(auditListHref(parseAuditFilters({}), 1)).toBe("/admin/audit");
  });
});

describe("auditPageInfo", () => {
  it("describes the first, middle and last page", () => {
    expect(auditPageInfo(60, 1)).toMatchObject({
      pageCount: 3,
      from: 1,
      to: AUDIT_PAGE_SIZE,
      hasPrevious: false,
      hasNext: true,
    });
    expect(auditPageInfo(60, 2)).toMatchObject({
      from: AUDIT_PAGE_SIZE + 1,
      to: AUDIT_PAGE_SIZE * 2,
      hasPrevious: true,
      hasNext: true,
    });
    expect(auditPageInfo(60, 3)).toMatchObject({
      from: AUDIT_PAGE_SIZE * 2 + 1,
      to: 60,
      hasPrevious: true,
      hasNext: false,
    });
  });

  it("stays honest for an empty log or a page past the end", () => {
    expect(auditPageInfo(0, 1)).toMatchObject({ total: 0, from: 0, to: 0, pageCount: 1 });
    expect(auditPageInfo(10, 5)).toMatchObject({ from: 0, to: 10, pageCount: 1 });
  });
});

describe("auditDetails", () => {
  it("shows a status change as one transition", () => {
    expect(auditDetails({ status: "confirmed" }, { status: "checked_in" })).toEqual([
      {
        key: "status",
        kind: "statusTransition",
        value: "checked_in",
        previous: "confirmed",
      },
    ]);
  });

  it("keeps allowlisted scalars from after and before", () => {
    const details = auditDetails(
      { notesLength: 4 },
      {
        pricePaise: 20050,
        durationMinutes: 30,
        isActive: true,
        day: "2026-12-22",
        opensAt: "09:00",
        action: "check_in",
        rowCount: 12,
      },
    );

    expect(details.map((detail) => detail.key)).toEqual([
      "pricePaise",
      "durationMinutes",
      "isActive",
      "day",
      "opensAt",
      "action",
    ]);
    expect(details[0]).toMatchObject({ kind: "money", value: 20050 });
    expect(details[2]).toMatchObject({ kind: "boolean", value: true });
    expect(details[3]).toMatchObject({ kind: "date", value: "2026-12-22" });
  });

  it("never copies names, mobiles, notes, tokens or message bodies", () => {
    const details = auditDetails(
      { status: "confirmed" },
      {
        fullName: "Priya Kumar",
        mobile: "9876543210",
        notes: "Prefers a fade",
        token: "eyJhbGciOiJIUzI1NiJ9.secret",
        message: "Your appointment is confirmed",
        email: "priya@example.test",
        url: "https://example.test/manage/abc",
        customerId: "c0000000-0000-4000-8000-000000000001",
      },
    );

    const text = JSON.stringify(details);

    expect(text).not.toContain("Priya");
    expect(text).not.toContain("9876543210");
    expect(text).not.toContain("fade");
    expect(text).not.toContain("eyJ");
    expect(text).not.toContain("priya@");
    expect(text).not.toContain("https://");
    // The only kept field is the previous status, which is not personal data.
    expect(details).toEqual([{ key: "status", kind: "text", value: "confirmed" }]);
  });

  it("rejects a mobile stored under a safe-looking status key", () => {
    expect(auditDetails(null, { status: "9876543210" })).toEqual([]);
  });

  it("ignores objects, arrays and overlong strings", () => {
    expect(
      auditDetails(null, {
        status: { nested: "value" },
        action: ["check_in"],
        category: "x".repeat(80),
      }),
    ).toEqual([]);
  });

  it("caps the details at six entries", () => {
    const details = auditDetails(null, {
      rowCount: 1,
      durationMinutes: 2,
      offsetMinutes: 3,
      notesLength: 4,
      affected: 5,
      offered: 6,
      unresolved: 7,
      ownerAlerts: 8,
    });

    expect(details).toHaveLength(6);
  });
});
