import { describe, expect, it } from "vitest";

import {
  formatStockDelta,
  isLowStock,
  isStockMovementReason,
  isValidMovementDelta,
  isValidProductDescription,
  isValidProductName,
  isValidProductPricePaise,
  isValidProductSku,
  isValidReorderLevel,
  isValidStockNote,
  isValidStockQuantity,
  MAX_MOVEMENT_MAGNITUDE,
  MAX_PRODUCT_PRICE_PAISE,
  MAX_REORDER_LEVEL,
  parseSignedIntegerText,
  parseWholeNumberText,
  reorderState,
  STOCK_MOVEMENT_REASONS,
  stockAfter,
} from "./inventory";

describe("stock movement reason rules", () => {
  it("lists every reason and recognises only those", () => {
    expect(STOCK_MOVEMENT_REASONS).toEqual([
      "purchase",
      "sale",
      "adjustment",
      "damage",
      "return",
    ]);

    for (const reason of STOCK_MOVEMENT_REASONS) {
      expect(isStockMovementReason(reason)).toBe(true);
    }

    expect(isStockMovementReason("gift")).toBe(false);
    expect(isStockMovementReason(null)).toBe(false);
  });

  it("requires purchase and return to add stock", () => {
    expect(isValidMovementDelta("purchase", 3)).toBe(true);
    expect(isValidMovementDelta("return", 1)).toBe(true);
    expect(isValidMovementDelta("purchase", 0)).toBe(false);
    expect(isValidMovementDelta("purchase", -1)).toBe(false);
    expect(isValidMovementDelta("return", -2)).toBe(false);
  });

  it("requires sale and damage to remove stock", () => {
    expect(isValidMovementDelta("sale", -1)).toBe(true);
    expect(isValidMovementDelta("damage", -4)).toBe(true);
    expect(isValidMovementDelta("sale", 0)).toBe(false);
    expect(isValidMovementDelta("sale", 2)).toBe(false);
    expect(isValidMovementDelta("damage", 1)).toBe(false);
  });

  it("allows adjustment in either direction but never zero", () => {
    expect(isValidMovementDelta("adjustment", 5)).toBe(true);
    expect(isValidMovementDelta("adjustment", -5)).toBe(true);
    expect(isValidMovementDelta("adjustment", 0)).toBe(false);
  });

  it("rejects fractions, out-of-range magnitudes and unknown reasons", () => {
    expect(isValidMovementDelta("sale", -1.5)).toBe(false);
    expect(isValidMovementDelta("sale", -MAX_MOVEMENT_MAGNITUDE - 1)).toBe(false);
    expect(isValidMovementDelta("purchase", MAX_MOVEMENT_MAGNITUDE + 1)).toBe(false);
    expect(isValidMovementDelta("gift", 1)).toBe(false);
    expect(isValidMovementDelta(null, 1)).toBe(false);
  });
});

describe("stock after a movement", () => {
  it("adds and removes whole units", () => {
    expect(stockAfter(10, -4)).toBe(6);
    expect(stockAfter(0, 5)).toBe(5);
    expect(stockAfter(3, -3)).toBe(0);
  });

  it("never goes below zero", () => {
    expect(stockAfter(3, -4)).toBeNull();
    expect(stockAfter(0, -1)).toBeNull();
  });

  it("rejects malformed inputs instead of guessing", () => {
    expect(stockAfter(-1, 5)).toBeNull();
    expect(stockAfter(2.5, 1)).toBeNull();
    expect(stockAfter(5, 1.5)).toBeNull();
    expect(stockAfter(Number.NaN, 1)).toBeNull();
  });
});

describe("low stock", () => {
  it("is true only for an active product strictly below its reorder level", () => {
    expect(isLowStock({ stockQuantity: 2, reorderLevel: 5, isActive: true })).toBe(true);
    expect(isLowStock({ stockQuantity: 5, reorderLevel: 5, isActive: true })).toBe(false);
    expect(isLowStock({ stockQuantity: 6, reorderLevel: 5, isActive: true })).toBe(false);
    expect(isLowStock({ stockQuantity: 2, reorderLevel: 5, isActive: false })).toBe(false);
    expect(isLowStock({ stockQuantity: 0, reorderLevel: 0, isActive: true })).toBe(false);
  });

  it("reports the three reorder states", () => {
    expect(reorderState({ stockQuantity: 1, reorderLevel: 1, isActive: false })).toBe("inactive");
    expect(reorderState({ stockQuantity: 1, reorderLevel: 1, isActive: true })).toBe("ok");
    expect(reorderState({ stockQuantity: 0, reorderLevel: 1, isActive: true })).toBe("low");
  });

  it("ignores malformed quantities", () => {
    expect(isLowStock({ stockQuantity: Number.NaN, reorderLevel: 5, isActive: true })).toBe(false);
    expect(isLowStock({ stockQuantity: 2, reorderLevel: -1, isActive: true })).toBe(false);
  });
});

describe("product field rules", () => {
  it("requires non-blank SKU and name within the limits", () => {
    expect(isValidProductSku("OIL-01")).toBe(true);
    expect(isValidProductSku("  ")).toBe(false);
    expect(isValidProductSku("x".repeat(65))).toBe(false);
    expect(isValidProductName("Beard oil")).toBe(true);
    expect(isValidProductName("   ")).toBe(false);
    expect(isValidProductName("x".repeat(121))).toBe(false);
  });

  it("allows an optional description but bounds it", () => {
    expect(isValidProductDescription(null)).toBe(true);
    expect(isValidProductDescription("")).toBe(true);
    expect(isValidProductDescription("x".repeat(2000))).toBe(true);
    expect(isValidProductDescription("x".repeat(2001))).toBe(false);
  });

  it("accepts integer paise zero or more up to the ceiling", () => {
    expect(isValidProductPricePaise(0)).toBe(true);
    expect(isValidProductPricePaise(19950)).toBe(true);
    expect(isValidProductPricePaise(MAX_PRODUCT_PRICE_PAISE)).toBe(true);
    expect(isValidProductPricePaise(MAX_PRODUCT_PRICE_PAISE + 1)).toBe(false);
    expect(isValidProductPricePaise(-1)).toBe(false);
    expect(isValidProductPricePaise(10.5)).toBe(false);
  });

  it("accepts reorder levels and stock as whole numbers zero or more", () => {
    expect(isValidReorderLevel(0)).toBe(true);
    expect(isValidReorderLevel(MAX_REORDER_LEVEL)).toBe(true);
    expect(isValidReorderLevel(MAX_REORDER_LEVEL + 1)).toBe(false);
    expect(isValidReorderLevel(-1)).toBe(false);
    expect(isValidReorderLevel(1.5)).toBe(false);

    expect(isValidStockQuantity(0)).toBe(true);
    expect(isValidStockQuantity(20)).toBe(true);
    expect(isValidStockQuantity(-1)).toBe(false);
    expect(isValidStockQuantity(2.5)).toBe(false);
  });

  it("bounds the optional movement note", () => {
    expect(isValidStockNote(null)).toBe(true);
    expect(isValidStockNote("x".repeat(500))).toBe(true);
    expect(isValidStockNote("x".repeat(501))).toBe(false);
  });
});

describe("parsing and formatting helpers", () => {
  it("parses whole-number text only", () => {
    expect(parseWholeNumberText(" 12 ")).toBe(12);
    expect(parseWholeNumberText("0")).toBe(0);
    expect(parseWholeNumberText("-1")).toBeNull();
    expect(parseWholeNumberText("1.5")).toBeNull();
    expect(parseWholeNumberText("1 2")).toBeNull();
    expect(parseWholeNumberText("")).toBeNull();
  });

  it("parses signed whole-number text with an optional plus", () => {
    expect(parseSignedIntegerText("+5")).toBe(5);
    expect(parseSignedIntegerText("-3")).toBe(-3);
    expect(parseSignedIntegerText(" 7 ")).toBe(7);
    expect(parseSignedIntegerText("0")).toBe(0);
    expect(parseSignedIntegerText("+")).toBeNull();
    expect(parseSignedIntegerText("2.0")).toBeNull();
    expect(parseSignedIntegerText("abc")).toBeNull();
  });

  it("formats deltas with an explicit plus when adding stock", () => {
    expect(formatStockDelta(3)).toBe("+3");
    expect(formatStockDelta(-2)).toBe("-2");
    expect(formatStockDelta(0)).toBe("0");
    expect(formatStockDelta(Number.NaN)).toBe("");
  });
});
