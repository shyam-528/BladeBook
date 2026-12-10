import { describe, expect, it } from "vitest";

import { formatPaise } from "./money";

describe("formatPaise", () => {
  it("formats whole rupees without decimals", () => {
    expect(formatPaise(20000)).toBe("₹200");
    expect(formatPaise(0)).toBe("₹0");
  });

  it("groups large amounts with Indian digit grouping", () => {
    expect(formatPaise(120000)).toBe("₹1,200");
    expect(formatPaise(12345600)).toBe("₹1,23,456");
  });

  it("keeps two decimals when paise are not whole rupees", () => {
    expect(formatPaise(12345)).toBe("₹123.45");
    expect(formatPaise(1)).toBe("₹0.01");
  });

  it("returns an empty string for a non-finite amount", () => {
    expect(formatPaise(Number.NaN)).toBe("");
    expect(formatPaise(Number.POSITIVE_INFINITY)).toBe("");
  });
});
