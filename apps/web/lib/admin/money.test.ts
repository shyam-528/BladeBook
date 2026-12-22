import { describe, expect, it } from "vitest";

import {
  canCreateExpense,
  canExportMoney,
  canOpenMoneyTab,
  canViewCommission,
  canViewExpenses,
  canViewMoney,
  commissionPaise,
  MONEY_TABS,
  moneyTabsForRole,
  parseMoneyDay,
  parseMoneyRange,
  parseMoneyTab,
  percentToBasisPoints,
  rangeDays,
  ruleForLine,
  summariseCommission,
  type CommissionLine,
  type CommissionRule,
} from "./money";

function rule(overrides: Partial<CommissionRule> = {}): CommissionRule {
  return {
    id: "rule-1",
    staffId: null,
    serviceId: null,
    commissionPercent: 10,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    isActive: true,
    ...overrides,
  };
}

function line(overrides: Partial<CommissionLine> = {}): CommissionLine {
  return {
    appointmentId: "appt-1",
    staffId: "staff-a",
    serviceId: "svc-1",
    serviceName: "Haircut",
    day: "2026-12-20",
    amountPaise: 20_000,
    ...overrides,
  };
}

describe("Money role matrix", () => {
  it("lets the owner do everything and the receptionist view money only", () => {
    expect(canViewMoney("owner")).toBe(true);
    expect(canViewMoney("receptionist")).toBe(true);
    expect(canViewMoney("barber")).toBe(false);

    expect(canExportMoney("receptionist")).toBe(true);
    expect(canExportMoney("barber")).toBe(false);

    expect(canViewCommission("owner")).toBe(true);
    expect(canViewCommission("receptionist")).toBe(false);
    expect(canViewCommission("barber")).toBe(false);

    expect(canViewExpenses("owner")).toBe(true);
    expect(canViewExpenses("receptionist")).toBe(false);
    expect(canCreateExpense("receptionist")).toBe(false);
    expect(canCreateExpense("owner")).toBe(true);
  });

  it("filters tabs per role", () => {
    expect(moneyTabsForRole("owner")).toEqual([...MONEY_TABS]);
    expect(moneyTabsForRole("receptionist")).toEqual(["payments", "refunds", "cashup", "export"]);
    expect(moneyTabsForRole("barber")).toEqual([]);
    expect(canOpenMoneyTab("receptionist", "expenses")).toBe(false);
    expect(canOpenMoneyTab("receptionist", "payments")).toBe(true);
  });

  it("parses a tab, falling back to the role's first tab", () => {
    expect(parseMoneyTab("commission", "owner")).toBe("commission");
    expect(parseMoneyTab("commission", "receptionist")).toBe("payments");
    expect(parseMoneyTab("expenses", "receptionist")).toBe("payments");
    expect(parseMoneyTab("nope", "owner")).toBe("payments");
    expect(parseMoneyTab(undefined, "owner")).toBe("payments");
    expect(parseMoneyTab(["refunds", "export"], "owner")).toBe("refunds");
  });
});

describe("day and range parsing", () => {
  it("keeps a valid day and falls back to today otherwise", () => {
    expect(parseMoneyDay("2026-12-22", "2026-12-20")).toEqual({
      day: "2026-12-22",
      invalid: false,
    });
    expect(parseMoneyDay("", "2026-12-20")).toEqual({ day: "2026-12-20", invalid: false });
    expect(parseMoneyDay("2026-02-30", "2026-12-20")).toEqual({
      day: "2026-12-20",
      invalid: true,
    });
  });

  it("counts inclusive days", () => {
    expect(rangeDays("2026-12-22", "2026-12-22")).toBe(1);
    expect(rangeDays("2026-12-01", "2026-12-22")).toBe(22);
    expect(rangeDays("2026-12-22", "2026-12-01")).toBeNull();
    expect(rangeDays("nope", "2026-12-22")).toBeNull();
  });

  it("defaults to today and reports an invalid range", () => {
    expect(parseMoneyRange(undefined, undefined, "2026-12-22")).toEqual({
      from: "2026-12-22",
      to: "2026-12-22",
      problem: null,
    });
    expect(parseMoneyRange("2026-12-10", "2026-12-22", "2026-12-22").problem).toBeNull();
    expect(parseMoneyRange("2026-12-22", "2026-12-10", "2026-12-22")).toEqual({
      from: "2026-12-22",
      to: "2026-12-22",
      problem: "order",
    });
    expect(parseMoneyRange("2025-12-01", "2026-12-22", "2026-12-22")).toEqual({
      from: "2026-12-22",
      to: "2026-12-22",
      problem: "tooLong",
    });
    // Exactly the cap is allowed.
    expect(parseMoneyRange("2025-12-22", "2026-12-22", "2026-12-22").problem).toBeNull();
  });
});

describe("commission arithmetic", () => {
  it("reads percentages as integer basis points", () => {
    expect(percentToBasisPoints(40)).toBe(4_000);
    expect(percentToBasisPoints("40.50")).toBe(4_050);
    expect(percentToBasisPoints(0)).toBe(0);
    expect(percentToBasisPoints(100)).toBe(10_000);
    expect(percentToBasisPoints(150)).toBe(10_000);
    expect(percentToBasisPoints(-5)).toBe(0);
    expect(percentToBasisPoints("not a number")).toBe(0);
  });

  it("rounds commission half up in integer paise", () => {
    expect(commissionPaise(20_000, 4_000)).toBe(8_000);
    expect(commissionPaise(333, 5_000)).toBe(167); // 166.5 -> 167
    expect(commissionPaise(1, 5_000)).toBe(1); // 0.5 -> 1
    expect(commissionPaise(1, 4_999)).toBe(0); // 0.4999 -> 0
    expect(commissionPaise(10_000, 3_333)).toBe(3_333);
    expect(Number.isInteger(commissionPaise(12_345, 3_333))).toBe(true);
  });

  it("prefers the most specific rule and then the newest", () => {
    const global = rule({ id: "global", commissionPercent: 5 });
    const service = rule({ id: "service", serviceId: "svc-1", commissionPercent: 8 });
    const staff = rule({ id: "staff", staffId: "staff-a", commissionPercent: 10 });
    const exact = rule({
      id: "exact",
      staffId: "staff-a",
      serviceId: "svc-1",
      commissionPercent: 15,
    });

    expect(ruleForLine([global], "staff-a", "svc-1", "2026-12-20")?.id).toBe("global");
    expect(ruleForLine([global, service], "staff-a", "svc-1", "2026-12-20")?.id).toBe("service");
    expect(ruleForLine([global, staff], "staff-a", "svc-1", "2026-12-20")?.id).toBe("staff");
    expect(ruleForLine([global, service, staff, exact], "staff-a", "svc-1", "2026-12-20")?.id).toBe(
      "exact",
    );

    const older = rule({ id: "older", staffId: "staff-a", effectiveFrom: "2026-01-01" });
    const newer = rule({ id: "newer", staffId: "staff-a", effectiveFrom: "2026-06-01" });

    expect(ruleForLine([older, newer], "staff-a", "svc-1", "2026-12-20")?.id).toBe("newer");
  });

  it("ignores inactive, future and expired rules", () => {
    expect(ruleForLine([rule({ isActive: false })], "staff-a", "svc-1", "2026-12-20")).toBeNull();
    expect(
      ruleForLine([rule({ effectiveFrom: "2026-12-21" })], "staff-a", "svc-1", "2026-12-20"),
    ).toBeNull();
    expect(
      ruleForLine([rule({ effectiveTo: "2026-12-19" })], "staff-a", "svc-1", "2026-12-20"),
    ).toBeNull();
  });

  it("summarises base and commission per barber with unmatched lines counted", () => {
    const summary = summariseCommission(
      [rule({ staffId: "staff-a", commissionPercent: 10 })],
      [
        line({ amountPaise: 20_000 }),
        line({ amountPaise: 10_000 }),
        line({ staffId: "staff-b", serviceId: "svc-2", amountPaise: 5_000 }),
      ],
    );

    const byStaff = new Map(summary.rows.map((row) => [row.staffId, row]));

    expect(byStaff.get("staff-a")).toMatchObject({
      basePaise: 30_000,
      commissionPaise: 3_000,
      lines: 2,
      linesWithoutRule: 0,
    });
    expect(byStaff.get("staff-b")).toMatchObject({
      basePaise: 5_000,
      commissionPaise: 0,
      lines: 1,
      linesWithoutRule: 1,
    });
    expect(summary.totalBasePaise).toBe(35_000);
    expect(summary.totalCommissionPaise).toBe(3_000);
    expect(summary.linesWithoutRule).toBe(1);
    // Higher commission first.
    expect(summary.rows[0]?.staffId).toBe("staff-a");
  });
});
