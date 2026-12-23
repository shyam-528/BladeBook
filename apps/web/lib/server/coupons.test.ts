import { beforeEach, describe, expect, it, vi } from "vitest";

const booking = vi.hoisted(() => ({
  findAppointmentById: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => booking);

const coupons = vi.hoisted(() => ({
  applyBookingCoupon: vi.fn(),
  findCouponByCode: vi.fn(),
  redeemBookingCoupon: vi.fn(),
}));

vi.mock("@/lib/data/coupons", () => coupons);

const manageToken = vi.hoisted(() => ({ verifyManageToken: vi.fn() }));

vi.mock("./manage-token", () => manageToken);

import { applyCouponToBooking, redeemCouponAfterConfirm, validateCouponForHold } from "./coupons";

const NOW = new Date("2026-12-20T10:00:00.000Z");
const APPOINTMENT_ID = "a0000000-0000-4000-8000-000000000101";
const COUPON_ID = "f0000000-0000-4000-8000-000000000001";

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    status: "held",
    manageTokenHash: "hash",
    holdExpiresAt: "2026-12-20T10:05:00.000Z",
    customerId: "c0000000-0000-4000-8000-000000000001",
    staffId: "d0000000-0000-4000-8000-000000000003",
    startsAt: "2026-12-21T05:00:00.000Z",
    blockedUntil: "2026-12-21T05:35:00.000Z",
    durationMinutes: 30,
    pricePaise: 20000,
    cancelledAt: null,
    couponId: null,
    couponCode: null,
    discountPaise: 0,
    ...overrides,
  };
}

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: COUPON_ID,
    code: "SAVE10",
    description: null,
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

beforeEach(() => {
  vi.clearAllMocks();
  booking.findAppointmentById.mockResolvedValue({ status: "ok", data: appointment() });
  booking.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  coupons.findCouponByCode.mockResolvedValue({ status: "ok", data: coupon() });
  coupons.applyBookingCoupon.mockResolvedValue({
    status: "ok",
    data: { couponId: COUPON_ID, couponCode: "SAVE10", discountPaise: 2000 },
  });
  coupons.redeemBookingCoupon.mockResolvedValue({ status: "ok", data: 2000 });
  manageToken.verifyManageToken.mockReturnValue(true);
});

describe("validateCouponForHold", () => {
  it("quotes the server-computed discount for a live hold", async () => {
    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: " save10 " },
      NOW,
    );

    expect(result).toEqual({
      status: "ok",
      data: { code: "SAVE10", discountPaise: 2000, totalPaise: 18000 },
    });
    expect(coupons.findCouponByCode).toHaveBeenCalledWith("SAVE10");
  });

  it("rejects an expired coupon", async () => {
    coupons.findCouponByCode.mockResolvedValue({
      status: "ok",
      data: coupon({ validUntil: "2026-12-19T00:00:00.000Z" }),
    });

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: "SAVE10" },
      NOW,
    );

    expect(result).toMatchObject({ status: "error", error: { code: "COUPON_EXPIRED" } });
  });

  it("rejects an inactive coupon", async () => {
    coupons.findCouponByCode.mockResolvedValue({
      status: "ok",
      data: coupon({ isActive: false }),
    });

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: "SAVE10" },
      NOW,
    );

    expect(result).toMatchObject({ status: "error", error: { code: "COUPON_INACTIVE" } });
  });

  it("rejects a coupon at its usage limit", async () => {
    coupons.findCouponByCode.mockResolvedValue({
      status: "ok",
      data: coupon({ maxRedemptions: 5, redemptionCount: 5 }),
    });

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: "SAVE10" },
      NOW,
    );

    expect(result).toMatchObject({ status: "error", error: { code: "COUPON_USAGE_LIMIT" } });
  });

  it("rejects an order below the minimum", async () => {
    coupons.findCouponByCode.mockResolvedValue({
      status: "ok",
      data: coupon({ minOrderPaise: 25000 }),
    });

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: "SAVE10" },
      NOW,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "COUPON_MIN_ORDER", details: { minOrderPaise: 25000 } },
    });
  });

  it("rejects an unknown code with a friendly error", async () => {
    coupons.findCouponByCode.mockResolvedValue({ status: "ok", data: null });

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "token", code: "NOPE" },
      NOW,
    );

    expect(result).toMatchObject({ status: "error", error: { code: "COUPON_NOT_FOUND" } });
  });

  it("rejects a wrong manage token like an unknown hold", async () => {
    manageToken.verifyManageToken.mockReturnValue(false);

    const result = await validateCouponForHold(
      { holdId: APPOINTMENT_ID, manageToken: "wrong", code: "SAVE10" },
      NOW,
    );

    expect(result).toMatchObject({
      status: "error",
      error: { code: "HOLD_NOT_FOUND", status: 404 },
    });
    expect(coupons.findCouponByCode).not.toHaveBeenCalled();
  });
});

describe("applyCouponToBooking", () => {
  it("stores the server-computed discount on the hold", async () => {
    const result = await applyCouponToBooking({
      appointmentId: APPOINTMENT_ID,
      code: "SAVE10",
      now: NOW,
    });

    expect(result).toEqual({
      status: "ok",
      data: { code: "SAVE10", discountPaise: 2000, totalPaise: 18000 },
    });
    expect(coupons.applyBookingCoupon).toHaveBeenCalledWith({
      appointmentId: APPOINTMENT_ID,
      couponId: COUPON_ID,
      couponCode: "SAVE10",
      discountPaise: 2000,
    });
  });

  it("does nothing when no code was sent", async () => {
    const result = await applyCouponToBooking({
      appointmentId: APPOINTMENT_ID,
      code: undefined,
      now: NOW,
    });

    expect(result).toEqual({ status: "ok", data: null });
    expect(coupons.applyBookingCoupon).not.toHaveBeenCalled();
  });

  it("is idempotent: a stored coupon is returned without a second write", async () => {
    booking.findAppointmentById.mockResolvedValue({
      status: "ok",
      data: appointment({
        couponId: COUPON_ID,
        couponCode: "SAVE10",
        discountPaise: 2000,
        pricePaise: 18000,
      }),
    });

    const result = await applyCouponToBooking({
      appointmentId: APPOINTMENT_ID,
      code: "SAVE10",
      now: NOW,
    });

    expect(result).toEqual({
      status: "ok",
      data: { code: "SAVE10", discountPaise: 2000, totalPaise: 18000 },
    });
    expect(coupons.applyBookingCoupon).not.toHaveBeenCalled();
  });

  it("stops before writing when the code is invalid", async () => {
    coupons.findCouponByCode.mockResolvedValue({ status: "ok", data: null });

    const result = await applyCouponToBooking({
      appointmentId: APPOINTMENT_ID,
      code: "NOPE",
      now: NOW,
    });

    expect(result).toMatchObject({ status: "error", error: { code: "COUPON_NOT_FOUND" } });
    expect(coupons.applyBookingCoupon).not.toHaveBeenCalled();
  });
});

describe("redeemCouponAfterConfirm", () => {
  it("counts the redemption through the atomic function", async () => {
    const redeemed = await redeemCouponAfterConfirm(APPOINTMENT_ID, NOW);

    expect(redeemed).toBe(2000);
    expect(coupons.redeemBookingCoupon).toHaveBeenCalledWith(APPOINTMENT_ID, NOW.toISOString());
  });

  it("a second call is a no-op (already counted)", async () => {
    coupons.redeemBookingCoupon.mockResolvedValue({ status: "ok", data: 0 });

    expect(await redeemCouponAfterConfirm(APPOINTMENT_ID, NOW)).toBe(0);
  });

  it("audits a failed redemption instead of failing the booking", async () => {
    coupons.redeemBookingCoupon.mockResolvedValue({ status: "error" });

    expect(await redeemCouponAfterConfirm(APPOINTMENT_ID, NOW)).toBe(0);
    expect(booking.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "coupon.redeem_failed" }),
    );
  });
});
