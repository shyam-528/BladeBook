/**
 * Coupon rules (Phase 7 T2).
 *
 * Pure and deterministic (docs/SPEC.md §4): the coupon row, the order amount
 * and "now" are inputs. The server decides the discount here - never from a
 * value the browser sent - and the booking stores the answer.
 *
 * Money is integer paise. A percentage discount is floored to whole paise, so
 * the shop never gives away a fraction more than the percentage says, and the
 * discount is always clamped to the order: a coupon can make a booking free,
 * never negative.
 */

export type CouponDiscountType = "percent" | "fixed";

/** The coupon fields the decision needs (the `coupons` row, camelCased). */
export interface CouponRules {
  code: string;
  discountType: CouponDiscountType;
  /** Percent (1-100) or paise, per `discountType`. */
  discountValue: number;
  /** Cap for percentage coupons, in paise; null means no cap. */
  maxDiscountPaise: number | null;
  /** Minimum order for the coupon to apply, in paise (0 = none). */
  minOrderPaise: number;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  isActive: boolean;
}

export type CouponRejection =
  "not_found" | "inactive" | "not_started" | "expired" | "min_order" | "usage_limit" | "invalid";

export type CouponDecision =
  | {
      ok: true;
      /** The normalised code, upper case, as stored. */
      code: string;
      discountPaise: number;
      /** Order minus the discount; what the customer pays. */
      totalPaise: number;
    }
  | { ok: false; reason: CouponRejection };

/** Normalises a typed coupon code: trimmed, upper case, inner spaces dropped. */
export function normalizeCouponCode(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

function toPaise(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function instant(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const parsed = Date.parse(value);

  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Validates one coupon against one order at one instant and computes the
 * discount. Reasons are ordered so the customer sees the most useful one:
 * existence, then the switch, then the window, then the order, then the cap.
 */
export function decideCoupon(
  coupon: CouponRules | null,
  orderPaise: number,
  now: Date,
): CouponDecision {
  if (coupon === null) {
    return { ok: false, reason: "not_found" };
  }

  const order = toPaise(orderPaise);
  const nowMs = now.getTime();

  if (!Number.isFinite(nowMs)) {
    return { ok: false, reason: "invalid" };
  }

  if (!coupon.isActive) {
    return { ok: false, reason: "inactive" };
  }

  const from = instant(coupon.validFrom);
  const until = instant(coupon.validUntil);

  if (from !== null && nowMs < from) {
    return { ok: false, reason: "not_started" };
  }

  if (until !== null && nowMs >= until) {
    return { ok: false, reason: "expired" };
  }

  if (order <= 0) {
    return { ok: false, reason: "invalid" };
  }

  if (order < toPaise(coupon.minOrderPaise)) {
    return { ok: false, reason: "min_order" };
  }

  if (
    coupon.maxRedemptions !== null &&
    coupon.redemptionCount >= Math.max(0, Math.trunc(coupon.maxRedemptions))
  ) {
    return { ok: false, reason: "usage_limit" };
  }

  const raw =
    coupon.discountType === "percent"
      ? Math.floor((order * toPaise(coupon.discountValue)) / 100)
      : toPaise(coupon.discountValue);

  const capped =
    coupon.discountType === "percent" && coupon.maxDiscountPaise !== null
      ? Math.min(raw, toPaise(coupon.maxDiscountPaise))
      : raw;
  const discount = Math.min(order, capped);

  if (discount <= 0) {
    return { ok: false, reason: "invalid" };
  }

  return {
    ok: true,
    code: coupon.code,
    discountPaise: discount,
    totalPaise: order - discount,
  };
}
