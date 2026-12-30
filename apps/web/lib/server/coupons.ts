import {
  decideCoupon,
  normalizeCouponCode,
  type CouponDecision,
  type CouponRejection,
} from "@/lib/domain/coupons";
import { findAppointmentById, insertAuditLog } from "@/lib/data/booking";
import { applyBookingCoupon, findCouponByCode, redeemBookingCoupon } from "@/lib/data/coupons";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { verifyManageToken } from "@/lib/server/manage-token";
import { isUuid } from "@/lib/server/validation";

/**
 * Online coupon redemption (Phase 7 T2).
 *
 * The code is only ever a hint: the coupon row, the order amount (the hold's
 * server price) and "now" are read on the server and `decideCoupon` computes
 * the discount. The browser sees the quote but never decides it, and the
 * confirm re-validates before storing anything.
 *
 * Applying is idempotent (the database stores the snapshot once), and counting
 * the redemption is a database function that flips a marker under a row lock -
 * so one appointment counts once, whatever the retries or races.
 */

const MAX_CODE_LENGTH = 40;
const MAX_TOKEN_LENGTH = 200;

export interface CouponQuote {
  code: string;
  discountPaise: number;
  /** Hold price minus the discount: what the customer pays. */
  totalPaise: number;
}

function rejectionError(reason: CouponRejection, details?: Record<string, unknown>) {
  switch (reason) {
    case "not_found":
      return serviceError("COUPON_NOT_FOUND", "That code is not valid.", 404);
    case "inactive":
      return serviceError("COUPON_INACTIVE", "That code is no longer available.", 409);
    case "not_started":
      return serviceError("COUPON_NOT_STARTED", "That code is not active yet.", 409);
    case "expired":
      return serviceError("COUPON_EXPIRED", "That code has expired.", 409);
    case "min_order":
      return serviceError(
        "COUPON_MIN_ORDER",
        "Your booking total is too low for that code.",
        409,
        details,
      );
    case "usage_limit":
      return serviceError("COUPON_USAGE_LIMIT", "That code has been fully used.", 409);
    case "invalid":
      return serviceError("COUPON_INVALID", "That code cannot be applied to this booking.", 409);
  }
}

function validationError(message: string) {
  return {
    status: "error" as const,
    error: serviceError("VALIDATION_ERROR", message, 400),
  };
}

/**
 * POST /api/v1/coupons/validate: quote one code against one hold.
 *
 * Authenticated by the hold's manage token, exactly like releasing a hold. It
 * writes nothing.
 */
export async function validateCouponForHold(
  input: { holdId: string; manageToken: string; code: string },
  now: Date = new Date(),
): Promise<ServiceResult<CouponQuote>> {
  if (!isUuid(input.holdId)) {
    return validationError("The hold id must be a uuid.");
  }

  if (input.manageToken.length === 0 || input.manageToken.length > MAX_TOKEN_LENGTH) {
    return {
      status: "error",
      error: serviceError("UNAUTHORIZED", "A manage token is required.", 401),
    };
  }

  const code = normalizeCouponCode(input.code);

  if (code.length === 0 || code.length > MAX_CODE_LENGTH) {
    return validationError("Enter a coupon code.");
  }

  const appointment = await findAppointmentById(input.holdId);

  if (appointment.status === "error") {
    return internalError();
  }

  if (
    appointment.data === null ||
    !verifyManageToken(input.manageToken, appointment.data.manageTokenHash)
  ) {
    return {
      status: "error",
      error: serviceError("HOLD_NOT_FOUND", "This hold link is invalid or has expired.", 404),
    };
  }

  const row = appointment.data;

  if (row.couponCode !== null && row.couponCode !== undefined) {
    // A retry after the coupon was stored: the stored answer wins.
    return {
      status: "ok",
      data: {
        code: row.couponCode,
        discountPaise: row.discountPaise ?? 0,
        totalPaise: Math.max(0, row.pricePaise),
      },
    };
  }

  if (row.status !== "held") {
    return {
      status: "error",
      error: serviceError("BOOKING_NOT_CONFIRMABLE", "This hold is no longer active.", 409),
    };
  }

  const quoted = await quoteCoupon(code, row.pricePaise, now);

  return quoted.status === "error" ? quoted : { status: "ok", data: quoted.data };
}

async function quoteCoupon(
  code: string,
  orderPaise: number,
  now: Date,
): Promise<ServiceResult<CouponQuote>> {
  const coupon = await findCouponByCode(code);

  if (coupon.status === "error") {
    return internalError();
  }

  const decision: CouponDecision = decideCoupon(
    coupon.data === null
      ? null
      : {
          code: coupon.data.code,
          discountType: coupon.data.discountType,
          discountValue: coupon.data.discountValue,
          maxDiscountPaise: coupon.data.maxDiscountPaise,
          minOrderPaise: coupon.data.minOrderPaise,
          validFrom: coupon.data.validFrom,
          validUntil: coupon.data.validUntil,
          maxRedemptions: coupon.data.maxRedemptions,
          redemptionCount: coupon.data.redemptionCount,
          isActive: coupon.data.isActive,
        },
    orderPaise,
    now,
  );

  if (!decision.ok) {
    return {
      status: "error",
      error: rejectionError(
        decision.reason,
        coupon.data === null ? undefined : { minOrderPaise: coupon.data.minOrderPaise },
      ),
    };
  }

  return {
    status: "ok",
    data: {
      code: decision.code,
      discountPaise: decision.discountPaise,
      totalPaise: decision.totalPaise,
    },
  };
}

/**
 * Stores the coupon on a held appointment before it is confirmed (called by
 * the confirm flow, after contact details). Null when no code was sent. Idempotent: an
 * appointment that already carries a coupon returns the stored quote.
 */
export async function applyCouponToBooking(input: {
  appointmentId: string;
  code: string | undefined;
  now: Date;
}): Promise<ServiceResult<CouponQuote | null>> {
  const code = normalizeCouponCode(input.code ?? "");

  if (code.length === 0) {
    return { status: "ok", data: null };
  }

  if (code.length > MAX_CODE_LENGTH) {
    return validationError("Enter a coupon code.");
  }

  const appointment = await findAppointmentById(input.appointmentId);

  if (appointment.status === "error") {
    return internalError();
  }

  if (appointment.data === null) {
    return {
      status: "error",
      error: serviceError("BOOKING_NOT_FOUND", "This booking link is invalid.", 404),
    };
  }

  const row = appointment.data;

  if (row.couponCode !== null && row.couponCode !== undefined) {
    return {
      status: "ok",
      data: {
        code: row.couponCode,
        discountPaise: row.discountPaise ?? 0,
        totalPaise: Math.max(0, row.pricePaise),
      },
    };
  }

  if (row.status !== "held") {
    return {
      status: "error",
      error: serviceError(
        "BOOKING_NOT_CONFIRMABLE",
        "This booking can no longer be confirmed.",
        409,
      ),
    };
  }

  const quoted = await quoteCoupon(code, row.pricePaise, input.now);

  if (quoted.status === "error") {
    return quoted;
  }

  const coupon = await findCouponByCode(code);

  if (coupon.status === "error") {
    return internalError();
  }

  if (coupon.data === null) {
    return {
      status: "error",
      error: rejectionError("not_found"),
    };
  }

  const applied = await applyBookingCoupon({
    appointmentId: row.id,
    couponId: coupon.data.id,
    couponCode: quoted.data.code,
    discountPaise: quoted.data.discountPaise,
  });

  if (applied.status === "error") {
    return internalError();
  }

  if (applied.data === null) {
    // The hold moved on between the read and the write (confirmed elsewhere or
    // expired). Re-read: if a coupon is stored now, that is the answer.
    const latest = await findAppointmentById(row.id);

    if (latest.status === "ok" && latest.data?.couponCode) {
      return {
        status: "ok",
        data: {
          code: latest.data.couponCode,
          discountPaise: latest.data.discountPaise ?? 0,
          totalPaise: Math.max(0, latest.data.pricePaise),
        },
      };
    }

    return {
      status: "error",
      error: serviceError(
        "BOOKING_NOT_CONFIRMABLE",
        "This booking can no longer be confirmed.",
        409,
      ),
    };
  }

  return {
    status: "ok",
    data: {
      code: applied.data.couponCode,
      discountPaise: applied.data.discountPaise,
      totalPaise: Math.max(0, row.pricePaise - applied.data.discountPaise),
    },
  };
}

/**
 * Counts the redemption of a confirmed booking, exactly once. Best effort: the
 * booking is already confirmed, so a failure is audit-logged (the healing path
 * is a later replay with the same guarded function) and never turned into an
 * error for the customer.
 */
export async function redeemCouponAfterConfirm(appointmentId: string, now: Date): Promise<number> {
  const redeemed = await redeemBookingCoupon(appointmentId, now.toISOString());

  if (redeemed.status === "ok") {
    return redeemed.data;
  }

  await insertAuditLog({
    action: "coupon.redeem_failed",
    entityTable: "appointments",
    entityId: appointmentId,
    actorRole: "system",
    after: { appointmentId, retryable: true },
  });

  return 0;
}

function internalError() {
  return {
    status: "error" as const,
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
