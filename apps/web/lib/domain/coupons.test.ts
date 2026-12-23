import { describe, expect, it } from "vitest";

import { decideCoupon, normalizeCouponCode, type CouponRules } from "./coupons";

const NOW = new Date("2026-12-20T10:00:00.000Z");

function coupon(overrides: Partial<CouponRules> = {}): CouponRules {
  return {
    code: "SAVE10",
    discountType: "percent",
    discountValue: 10,
    maxDiscountPaise: null,
    minOrderPaise: 0,
    validFrom: null,
    validUntil: null,
    maxRedemptions: null,
    redemptionCount: 0,
    isActive: true,
    ...overrides,
  };
}

describe("normalizeCouponCode", () => {
  it("trims, upper-cases and drops inner spaces", () => {
    expect(normalizeCouponCode("  save 10 ")).toBe("SAVE10");
  });
});

describe("decideCoupon", () => {
  it("rejects an unknown code", () => {
    expect(decideCoupon(null, 20000, NOW)).toEqual({ ok: false, reason: "not_found" });
  });

  it("computes a percentage discount in whole paise", () => {
    expect(decideCoupon(coupon(), 20000, NOW)).toEqual({
      ok: true,
      code: "SAVE10",
      discountPaise: 2000,
      totalPaise: 18000,
    });
  });

  it("floors a percentage that does not divide evenly", () => {
    expect(decideCoupon(coupon({ discountValue: 15 }), 1999, NOW)).toMatchObject({
      ok: true,
      discountPaise: 299,
      totalPaise: 1700,
    });
  });

  it("caps a percentage discount", () => {
    expect(decideCoupon(coupon({ maxDiscountPaise: 5000 }), 100000, NOW)).toMatchObject({
      ok: true,
      discountPaise: 5000,
    });
  });

  it("computes a fixed discount", () => {
    expect(
      decideCoupon(coupon({ discountType: "fixed", discountValue: 5000 }), 20000, NOW),
    ).toMatchObject({ ok: true, discountPaise: 5000, totalPaise: 15000 });
  });

  it("never discounts more than the order", () => {
    expect(
      decideCoupon(coupon({ discountType: "fixed", discountValue: 50000 }), 20000, NOW),
    ).toMatchObject({ ok: true, discountPaise: 20000, totalPaise: 0 });
  });

  it("rejects an inactive coupon", () => {
    expect(decideCoupon(coupon({ isActive: false }), 20000, NOW)).toEqual({
      ok: false,
      reason: "inactive",
    });
  });

  it("rejects a coupon that has not started", () => {
    expect(decideCoupon(coupon({ validFrom: "2026-12-21T00:00:00.000Z" }), 20000, NOW)).toEqual({
      ok: false,
      reason: "not_started",
    });
  });

  it("rejects an expired coupon at the boundary", () => {
    expect(decideCoupon(coupon({ validUntil: "2026-12-20T10:00:00.000Z" }), 20000, NOW)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("accepts a coupon inside its window", () => {
    expect(
      decideCoupon(
        coupon({
          validFrom: "2026-12-01T00:00:00.000Z",
          validUntil: "2026-12-31T00:00:00.000Z",
        }),
        20000,
        NOW,
      ).ok,
    ).toBe(true);
  });

  it("rejects an order below the minimum", () => {
    expect(decideCoupon(coupon({ minOrderPaise: 25000 }), 20000, NOW)).toEqual({
      ok: false,
      reason: "min_order",
    });
  });

  it("rejects a coupon whose redemption limit is reached", () => {
    expect(decideCoupon(coupon({ maxRedemptions: 5, redemptionCount: 5 }), 20000, NOW)).toEqual({
      ok: false,
      reason: "usage_limit",
    });
  });

  it("accepts one redemption below the limit", () => {
    expect(decideCoupon(coupon({ maxRedemptions: 5, redemptionCount: 4 }), 20000, NOW).ok).toBe(
      true,
    );
  });

  it("rejects a zero order", () => {
    expect(decideCoupon(coupon(), 0, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a coupon that discounts nothing", () => {
    expect(decideCoupon(coupon({ discountValue: 0 }), 20000, NOW)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});
