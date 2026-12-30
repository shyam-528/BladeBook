import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { CouponDiscountType } from "@/lib/domain/coupons";

/**
 * Coupon persistence (Phase 7 T2).
 *
 * Reads are service-role: the public booking flow validates a code on the
 * server before confirmation, and `coupons` has no anon RLS policy. The two writes are
 * database functions so they stay atomic:
 *
 * - `apply_booking_coupon` snapshots the coupon and the server-computed
 *   discount onto a held appointment, once (a retry returns the stored answer).
 * - `redeem_booking_coupon` increments `redemption_count` exactly once per
 *   appointment: it flips `coupon_redeemed_at` under a row lock first, so two
 *   concurrent callers can never both count the same redemption.
 */

export type DataResult<T> = { status: "ok"; data: T } | { status: "error" };

function ok<T>(data: T): DataResult<T> {
  return { status: "ok", data };
}

const FAILED = { status: "error" } as const;

export interface CouponRecord {
  id: string;
  code: string;
  description: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  isActive: boolean;
}

type CouponRow = {
  id: string;
  code: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_paise: number | null;
  min_order_paise: number;
  valid_from: string | null;
  valid_until: string | null;
  max_redemptions: number | null;
  redemption_count: number;
  is_active: boolean;
};

const COUPON_COLUMNS =
  "id, code, description, discount_type, discount_value, max_discount_paise, min_order_paise, valid_from, valid_until, max_redemptions, redemption_count, is_active";

function mapCoupon(row: CouponRow): CouponRecord {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscountPaise: row.max_discount_paise,
    minOrderPaise: row.min_order_paise,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    maxRedemptions: row.max_redemptions,
    redemptionCount: row.redemption_count,
    isActive: row.is_active,
  };
}

/** One coupon by its normalised (upper-case) code, or null. */
export async function findCouponByCode(code: string): Promise<DataResult<CouponRecord | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin
      .from("coupons")
      .select(COUPON_COLUMNS)
      .eq("code", code)
      .maybeSingle();

    if (error) {
      return FAILED;
    }

    return ok(data ? mapCoupon(data as CouponRow) : null);
  } catch {
    return FAILED;
  }
}

export interface AppliedCoupon {
  couponId: string;
  couponCode: string;
  discountPaise: number;
}

/**
 * Stores the coupon and the discount on a held appointment. Idempotent: if a
 * coupon is already stored, the stored answer is returned unchanged, so a
 * retried confirm never discounts twice.
 */
export async function applyBookingCoupon(input: {
  appointmentId: string;
  couponId: string;
  couponCode: string;
  discountPaise: number;
}): Promise<DataResult<AppliedCoupon | null>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("apply_booking_coupon", {
      p_appointment_id: input.appointmentId,
      p_coupon_id: input.couponId,
      p_coupon_code: input.couponCode,
      p_discount_paise: input.discountPaise,
    });

    if (error) {
      return FAILED;
    }

    const row = (
      (data ?? []) as {
        coupon_id: string | null;
        coupon_code: string | null;
        discount_paise: number;
      }[]
    )[0];

    if (!row || row.coupon_id === null || row.coupon_code === null) {
      return ok(null);
    }

    return ok({
      couponId: row.coupon_id,
      couponCode: row.coupon_code,
      discountPaise: row.discount_paise,
    });
  } catch {
    return FAILED;
  }
}

/**
 * Counts this appointment's redemption once. Returns the discount that was
 * redeemed, or 0 when there was nothing left to redeem (no coupon, already
 * counted, or the appointment was never confirmed).
 */
export async function redeemBookingCoupon(
  appointmentId: string,
  nowIso: string,
): Promise<DataResult<number>> {
  const admin = getSupabaseAdminClient();

  if (!admin) {
    return FAILED;
  }

  try {
    const { data, error } = await admin.rpc("redeem_booking_coupon", {
      p_appointment_id: appointmentId,
      p_now: nowIso,
    });

    if (error) {
      return FAILED;
    }

    return ok(typeof data === "number" ? data : 0);
  } catch {
    return FAILED;
  }
}
