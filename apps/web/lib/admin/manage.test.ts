import { describe, expect, it } from "vitest";

import {
  canManageCatalogue,
  formatRupeesInput,
  isCalendarDate,
  isDateKey,
  isDiscountType,
  isLocalDateTime,
  isValidTimeRange,
  isWeekday,
  parseRupeesToPaise,
  splitLocalDateTime,
  timeToMinutes,
  WEEKDAY_ORDER,
  weekdayLabelKey,
} from "./manage";

describe("canManageCatalogue", () => {
  it("allows the owner only", () => {
    expect(canManageCatalogue("owner")).toBe(true);
    expect(canManageCatalogue("receptionist")).toBe(false);
    expect(canManageCatalogue("barber")).toBe(false);
  });
});

describe("parseRupeesToPaise", () => {
  it("converts whole rupees and paise exactly", () => {
    expect(parseRupeesToPaise("200")).toBe(20000);
    expect(parseRupeesToPaise("120")).toBe(12000);
    expect(parseRupeesToPaise("0")).toBe(0);
    expect(parseRupeesToPaise("1.5")).toBe(150);
    expect(parseRupeesToPaise("99.99")).toBe(9999);
  });

  it("accepts grouping commas, a rupee sign and surrounding spaces", () => {
    expect(parseRupeesToPaise(" 1,200 ")).toBe(120000);
    expect(parseRupeesToPaise("₹ 250.25")).toBe(25025);
  });

  it("rejects anything that is not a plain non-negative amount", () => {
    expect(parseRupeesToPaise("")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
    expect(parseRupeesToPaise("-10")).toBeNull();
    expect(parseRupeesToPaise("1.234")).toBeNull();
    expect(parseRupeesToPaise("1e3")).toBeNull();
    expect(parseRupeesToPaise("200.00.00")).toBeNull();
    expect(parseRupeesToPaise("9999999999")).toBeNull();
  });
});

describe("formatRupeesInput", () => {
  it("round-trips a stored price into editable rupee text", () => {
    expect(formatRupeesInput(20000)).toBe("200");
    expect(formatRupeesInput(20050)).toBe("200.50");
    expect(formatRupeesInput(5)).toBe("0.05");
    expect(formatRupeesInput(0)).toBe("0");
  });
});

describe("weekdays", () => {
  it("orders the week from Monday and names every day", () => {
    expect(WEEKDAY_ORDER).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(weekdayLabelKey(2)).toBe("admin.manage.weekday.tuesday");
    expect(weekdayLabelKey(0)).toBe("admin.manage.weekday.sunday");
    expect(weekdayLabelKey(9)).toBe("admin.manage.weekday.unknown");
  });

  it("accepts only real weekdays", () => {
    expect(isWeekday(0)).toBe(true);
    expect(isWeekday(6)).toBe(true);
    expect(isWeekday(7)).toBe(false);
    expect(isWeekday(1.5)).toBe(false);
  });
});

describe("times", () => {
  it("checks HH:MM and same-day ranges", () => {
    expect(timeToMinutes("09:30")).toBe(570);
    expect(timeToMinutes("9:30")).toBeNull();
    expect(isValidTimeRange("09:00", "18:00")).toBe(true);
    expect(isValidTimeRange("18:00", "09:00")).toBe(false);
    expect(isValidTimeRange("09:00", "09:00")).toBe(false);
  });

  it("splits a datetime-local value", () => {
    expect(isLocalDateTime("2026-12-21T14:30")).toBe(true);
    expect(isLocalDateTime("2026-12-21 14:30")).toBe(false);
    expect(isLocalDateTime("2026-12-21T24:00")).toBe(false);
    expect(splitLocalDateTime("2026-12-21T14:30")).toEqual({
      date: "2026-12-21",
      time: "14:30",
    });
    expect(splitLocalDateTime("nope")).toBeNull();
  });
});

describe("small predicates", () => {
  it("recognises discount types and date keys", () => {
    expect(isDiscountType("percent")).toBe(true);
    expect(isDiscountType("fixed")).toBe(true);
    expect(isDiscountType("bogus")).toBe(false);
    expect(isDateKey("2026-12-21")).toBe(true);
    expect(isDateKey("21-12-2026")).toBe(false);
    expect(isCalendarDate("2026-12-21")).toBe(true);
    expect(isCalendarDate("2026-02-31")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
  });
});
