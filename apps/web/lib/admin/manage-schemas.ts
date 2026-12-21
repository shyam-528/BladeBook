import { z } from "zod";

import { t } from "@/lib/messages";

import {
  DISCOUNT_TYPES,
  formatRupeesInput,
  isCalendarDate,
  isLocalDateTime,
  isTimeOfDay,
  isValidTimeRange,
  isWeekday,
  MAX_DURATION_MINUTES,
  MAX_PRICE_RUPEES,
  parseRupeesToPaise,
} from "./manage";

/**
 * Zod schemas for the Manage forms (docs/UX-JOURNEYS.md §6.2).
 *
 * Used twice, never trusted once: the server action parses the FormData with
 * them (returning field errors to the form), and the service parses the same
 * typed input again before a write. Prices arrive as rupee text and leave the
 * schema as integer paise, so no client-supplied paise value is ever stored.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const recordIdSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, t("admin.manage.errors.invalidId"));

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, t("admin.manage.errors.required"))
    .max(max, t("admin.manage.errors.tooLong", { max }));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, t("admin.manage.errors.tooLong", { max }))
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value));

const timeField = z
  .string()
  .trim()
  .refine(isTimeOfDay, t("admin.manage.errors.time"));

const localDateTimeField = z
  .string()
  .trim()
  .refine(isLocalDateTime, t("admin.manage.errors.localDateTime"));

const dateField = z.string().trim().refine(isCalendarDate, t("admin.manage.errors.date"));

/** Rupee text -> integer paise. A hidden paise field is never read. */
const rupeesField = z
  .string()
  .trim()
  .min(1, t("admin.manage.errors.priceRequired"))
  .transform((value, ctx) => {
    const paise = parseRupeesToPaise(value);

    if (paise === null) {
      ctx.addIssue({ code: "custom", message: t("admin.manage.errors.price") });
      return z.NEVER;
    }

    return paise;
  });

const durationField = z
  .string()
  .trim()
  .regex(/^\d+$/, t("admin.manage.errors.duration"))
  .transform(Number)
  .refine(
    (value) => value > 0 && value <= MAX_DURATION_MINUTES,
    t("admin.manage.errors.duration"),
  );

const optionalStaffId = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .refine(
    (value) => value === null || UUID_PATTERN.test(value),
    t("admin.manage.errors.invalidId"),
  );

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

export const serviceFieldsSchema = z.object({
  name: requiredText(120),
  slug: z
    .string()
    .trim()
    .min(1, t("admin.manage.errors.required"))
    .max(80, t("admin.manage.errors.tooLong", { max: 80 }))
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, t("admin.manage.errors.slug")),
  description: optionalText(2000),
  category: optionalText(60),
  priceRupees: rupeesField.refine(
    (paise) => paise <= MAX_PRICE_RUPEES * 100,
    t("admin.manage.errors.price"),
  ),
  durationMinutes: durationField,
  isPublished: z.boolean(),
  isActive: z.boolean(),
});

/** Editable service fields; the rupee text leaves as integer paise. */
export const serviceInputSchema = serviceFieldsSchema.transform(({ priceRupees, ...rest }) => ({
  ...rest,
  pricePaise: priceRupees,
}));

export type ServiceInput = z.infer<typeof serviceInputSchema>;

export const serviceUpdateSchema = serviceFieldsSchema
  .extend({ id: recordIdSchema })
  .transform(({ id, priceRupees, ...rest }) => ({ id, ...rest, pricePaise: priceRupees }));

export type ServiceUpdateInput = z.infer<typeof serviceUpdateSchema>;

/** The service boundary re-checks the canonical shape (paise, not rupee text). */
export const serviceWriteSchema = z.object({
  name: requiredText(120),
  slug: z
    .string()
    .trim()
    .min(1, t("admin.manage.errors.required"))
    .max(80, t("admin.manage.errors.tooLong", { max: 80 }))
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, t("admin.manage.errors.slug")),
  description: z.string().max(2000).nullable(),
  category: z.string().max(60).nullable(),
  pricePaise: z.number().int().min(0).max(MAX_PRICE_RUPEES * 100),
  durationMinutes: z.number().int().min(1).max(MAX_DURATION_MINUTES),
  isPublished: z.boolean(),
  isActive: z.boolean(),
});

export const serviceUpdateWriteSchema = serviceWriteSchema.extend({ id: recordIdSchema });

export const serviceToggleSchema = z.object({
  id: recordIdSchema,
  isActive: z.boolean(),
});

// ---------------------------------------------------------------------------
// Staff and skills
// ---------------------------------------------------------------------------

export const staffInputSchema = z.object({
  displayName: requiredText(120),
  title: optionalText(120),
  bio: optionalText(2000),
  isBookable: z.boolean(),
  isActive: z.boolean(),
});

export type StaffInput = z.infer<typeof staffInputSchema>;

export const staffUpdateSchema = staffInputSchema.extend({ id: recordIdSchema });

export const staffServicesSchema = z.object({
  staffId: recordIdSchema,
  serviceIds: z
    .array(recordIdSchema)
    .max(200, t("admin.manage.errors.tooManyServices")),
});

export type StaffServicesInput = z.infer<typeof staffServicesSchema>;

// ---------------------------------------------------------------------------
// Working hours
// ---------------------------------------------------------------------------

export const workingHoursInputSchema = z
  .object({
    staffId: optionalStaffId,
    weekday: z
      .string()
      .trim()
      .transform(Number)
      .refine(isWeekday, t("admin.manage.errors.weekday")),
    opensAt: timeField,
    closesAt: timeField,
  })
  .refine((value) => isValidTimeRange(value.opensAt, value.closesAt), {
    path: ["closesAt"],
    message: t("admin.manage.errors.timeRange"),
  });

export type WorkingHoursInput = z.infer<typeof workingHoursInputSchema>;

/** The service boundary re-checks the canonical shape (weekday as a number). */
export const workingHoursWriteSchema = z
  .object({
    staffId: z.string().regex(UUID_PATTERN).nullable(),
    weekday: z.number().int().min(0).max(6),
    opensAt: timeField,
    closesAt: timeField,
  })
  .refine((value) => isValidTimeRange(value.opensAt, value.closesAt), {
    path: ["closesAt"],
    message: t("admin.manage.errors.timeRange"),
  });

export const workingHoursToggleSchema = z.object({
  id: recordIdSchema,
  isActive: z.boolean(),
});

// ---------------------------------------------------------------------------
// Time off
// ---------------------------------------------------------------------------

export const timeOffInputSchema = z
  .object({
    staffId: recordIdSchema,
    startsAtLocal: localDateTimeField,
    endsAtLocal: localDateTimeField,
    reason: optionalText(500),
  })
  .refine((value) => value.endsAtLocal > value.startsAtLocal, {
    path: ["endsAtLocal"],
    message: t("admin.manage.errors.timeOffRange"),
  });

export type TimeOffInput = z.infer<typeof timeOffInputSchema>;

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

export const holidayInputSchema = z
  .object({
    holidayDate: dateField,
    name: requiredText(120),
    isClosed: z.boolean(),
    opensAt: z.string().trim(),
    closesAt: z.string().trim(),
  })
  .superRefine((value, ctx) => {
    if (value.isClosed) {
      return;
    }

    if (!isTimeOfDay(value.opensAt) || !isTimeOfDay(value.closesAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["opensAt"],
        message: t("admin.manage.errors.holidayHours"),
      });
      return;
    }

    if (!isValidTimeRange(value.opensAt, value.closesAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["closesAt"],
        message: t("admin.manage.errors.timeRange"),
      });
    }
  });

export type HolidayInput = z.infer<typeof holidayInputSchema>;

// ---------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------

const couponFieldsSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, t("admin.manage.errors.couponCode"))
    .max(40, t("admin.manage.errors.tooLong", { max: 40 }))
    .regex(/^[A-Za-z0-9_-]+$/, t("admin.manage.errors.couponCode"))
    .transform((value) => value.toUpperCase()),
  description: optionalText(200),
  discountType: z.enum(DISCOUNT_TYPES, { error: t("admin.manage.errors.discountType") }),
  /** Percent as an integer, or rupee text for a fixed amount. */
  discountValue: z.string().trim().min(1, t("admin.manage.errors.discountValue")),
  /** Rupee text; empty means no cap. Only meaningful for percent coupons. */
  maxDiscountRupees: z.string().trim(),
  minOrderRupees: z.string().trim(),
  validFromLocal: z.string().trim(),
  validUntilLocal: z.string().trim(),
  maxRedemptions: z.string().trim(),
  isActive: z.boolean(),
});

function refineCoupon(
  value: z.infer<typeof couponFieldsSchema>,
  ctx: z.RefinementCtx,
): void {
  if (value.discountType === "percent") {
    if (
      !/^\d{1,3}$/.test(value.discountValue) ||
      Number(value.discountValue) < 1 ||
      Number(value.discountValue) > 100
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["discountValue"],
        message: t("admin.manage.errors.percentRange"),
      });
    }
  } else if (parseRupeesToPaise(value.discountValue) === null) {
    ctx.addIssue({
      code: "custom",
      path: ["discountValue"],
      message: t("admin.manage.errors.price"),
    });
  }

  if (value.maxDiscountRupees !== "" && parseRupeesToPaise(value.maxDiscountRupees) === null) {
    ctx.addIssue({
      code: "custom",
      path: ["maxDiscountRupees"],
      message: t("admin.manage.errors.price"),
    });
  }

  if (value.discountType === "fixed" && value.maxDiscountRupees !== "") {
    ctx.addIssue({
      code: "custom",
      path: ["maxDiscountRupees"],
      message: t("admin.manage.errors.maxDiscountPercentOnly"),
    });
  }

  if (value.minOrderRupees !== "" && parseRupeesToPaise(value.minOrderRupees) === null) {
    ctx.addIssue({
      code: "custom",
      path: ["minOrderRupees"],
      message: t("admin.manage.errors.price"),
    });
  }

  if (value.validFromLocal !== "" && !isLocalDateTime(value.validFromLocal)) {
    ctx.addIssue({
      code: "custom",
      path: ["validFromLocal"],
      message: t("admin.manage.errors.localDateTime"),
    });
  }

  if (value.validUntilLocal !== "" && !isLocalDateTime(value.validUntilLocal)) {
    ctx.addIssue({
      code: "custom",
      path: ["validUntilLocal"],
      message: t("admin.manage.errors.localDateTime"),
    });
  }

  if (
    value.validFromLocal !== "" &&
    value.validUntilLocal !== "" &&
    isLocalDateTime(value.validFromLocal) &&
    isLocalDateTime(value.validUntilLocal) &&
    value.validUntilLocal <= value.validFromLocal
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["validUntilLocal"],
      message: t("admin.manage.errors.validity"),
    });
  }

  if (
    value.maxRedemptions !== "" &&
    (!/^\d+$/.test(value.maxRedemptions) || Number(value.maxRedemptions) < 1)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["maxRedemptions"],
      message: t("admin.manage.errors.redemptions"),
    });
  }
}

export const couponInputSchema = couponFieldsSchema.superRefine(refineCoupon);

export type CouponInput = z.infer<typeof couponInputSchema>;

export const couponUpdateSchema = couponFieldsSchema
  .extend({ id: recordIdSchema })
  .superRefine(refineCoupon);

export type CouponUpdateInput = z.infer<typeof couponUpdateSchema>;

export const couponToggleSchema = z.object({
  id: recordIdSchema,
  isActive: z.boolean(),
});

// ---------------------------------------------------------------------------
// Shared by the UI
// ---------------------------------------------------------------------------

/** Text an edit form starts with for a stored coupon value. */
export function couponValueInput(discountType: "percent" | "fixed", value: number): string {
  return discountType === "percent" ? String(value) : formatRupeesInput(value);
}
