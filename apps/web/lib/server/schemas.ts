import { MAX_SERVICES } from "@/lib/booking-options";
import { z } from "zod";
import { MAX_FEEDBACK_COMMENT_LENGTH } from "@/lib/automation/retention";
import { OTP_PURPOSES } from "@/lib/server/otp-purpose";
import {
  MAX_AVAILABILITY_DAYS,
  isLocalDate,
  isUuid,
  localDateSpan,
  normalizeIndianMobile,
  parseInstant,
} from "@/lib/server/validation";

/**
 * Zod request schemas for the /api/v1 routes.
 *
 * Objects strip unknown keys by default, so client-supplied price, duration,
 * status or customer fields never reach a service (docs/SPEC.md §2 rule 2).
 * T6 moved the T2 availability and hold parsers here too: one validation
 * mechanism, one error shape.
 */

const mobile = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((value) => normalizeIndianMobile(value) !== null, {
    message: "Enter a valid Indian mobile number.",
  })
  .transform((value) => normalizeIndianMobile(value) ?? value);

const otpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "The code is 6 digits.");

export { OTP_PURPOSES };

export const otpRequestSchema = z.object({
  mobile,
  /**
   * `booking` (default) confirms a hold; `session` signs in to My bookings.
   * The purpose is not a client freedom beyond these two values, and the
   * verifier always asks for the matching one.
   */
  purpose: z.enum(OTP_PURPOSES).optional(),
});

export type OtpRequestBody = z.infer<typeof otpRequestSchema>;

/** Trims a query value, treating anything that is not a string as absent. */
function queryText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** `GET /api/v1/availability?service=...&date=...|from=...&to=...&staff=...` */
const additionalServices = z.array(z.string().trim().min(1).max(200)).max(MAX_SERVICES - 1);

export interface AvailabilityQuery {
  additionalServices?: string[];
  service: string;
  from: string;
  to: string;
  staffId?: string;
}

export const availabilityQuerySchema = z
  .object({
    service: z.preprocess(
      queryText,
      z.string().min(1, "service is required").max(200, "service must be at most 200 characters"),
    ),
    extra: z
      .string()
      .max(201 * MAX_SERVICES)
      .transform((value) => value.split(","))
      .pipe(additionalServices)
      .optional(),
    date: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    staff: z.string().optional(),
  })
  .superRefine((query, ctx) => {
    const { date, from: fromParam, to: toParam } = query;
    const hasRange = date !== undefined || (fromParam !== undefined && toParam !== undefined);

    let from = "";
    let to = "";

    if (date !== undefined) {
      if (fromParam !== undefined || toParam !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["date"],
          message: "use either date, or from and to",
        });
      }

      from = date.trim();
      to = date.trim();
    } else if (fromParam !== undefined && toParam !== undefined) {
      from = fromParam.trim();
      to = toParam.trim();
    } else {
      ctx.addIssue({
        code: "custom",
        path: ["date"],
        message: "provide date, or both from and to",
      });
    }

    let fromInvalid = false;
    let toInvalid = false;

    // An empty `date=` is a range that is not a real date, not "no range".
    if (hasRange && !isLocalDate(from)) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "from must be a real date, YYYY-MM-DD",
      });
      fromInvalid = true;
    }

    if (hasRange && !isLocalDate(to)) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "to must be a real date, YYYY-MM-DD",
      });
      toInvalid = true;
    }

    if (hasRange && !fromInvalid && !toInvalid) {
      if (from <= to) {
        if (localDateSpan(from, to) > MAX_AVAILABILITY_DAYS) {
          ctx.addIssue({
            code: "custom",
            path: ["to"],
            message: `the range must be at most ${MAX_AVAILABILITY_DAYS} days`,
          });
        }
      } else {
        ctx.addIssue({
          code: "custom",
          path: ["to"],
          message: "to must not be before from",
        });
      }
    }

    const staff = query.staff?.trim() ?? "";

    if (staff.length > 0 && !isUuid(staff)) {
      ctx.addIssue({
        code: "custom",
        path: ["staff"],
        message: "staff must be a uuid",
      });
    }
  })
  .transform((query): AvailabilityQuery => {
    let from = "";
    let to = "";

    if (query.date !== undefined) {
      from = query.date.trim();
      to = query.date.trim();
    } else if (query.from !== undefined && query.to !== undefined) {
      from = query.from.trim();
      to = query.to.trim();
    }

    const result: AvailabilityQuery = { service: query.service, from, to };
    if (query.extra) result.additionalServices = query.extra;
    const staff = query.staff?.trim() ?? "";

    if (staff.length > 0) {
      result.staffId = staff;
    }

    return result;
  });

/** A trimmed string that must not be blank, with an explicit message. */
function requiredText(missingMessage: string, tooLong?: { max: number; message: string }) {
  const text = z.string().min(1, missingMessage);

  return z.preprocess(
    queryText,
    tooLong === undefined ? text : text.max(tooLong.max, tooLong.message),
  );
}

/** An optional uuid; `null` and absent mean "not supplied". */
function optionalUuid(message: string) {
  return z.preprocess((value) => {
    if (value === undefined || value === null) {
      return undefined;
    }

    return typeof value === "string" ? value : "not-a-uuid";
  }, z.uuid(message).optional());
}

export interface CreateHoldBody {
  additionalServices?: string[];
  serviceId: string;
  startsAt: string;
  staffId?: string;
  anyBarber?: boolean;
}

/**
 * `POST /api/v1/holds`.
 *
 * Only these selection fields are read; anything else in the body (price,
 * duration, status, customer, ...) is ignored by construction. No barber means
 * "any available", which is the server's assignment rule.
 */
export const createHoldSchema = z
  .object({
    additionalServices: additionalServices.optional(),
    serviceId: requiredText("serviceId is required", {
      max: 200,
      message: "serviceId must be at most 200 characters",
    }),
    startsAt: z.preprocess(
      queryText,
      z
        .string()
        .min(1, "startsAt is required")
        .max(64, "startsAt must be an ISO instant with an offset")
        .refine((value) => parseInstant(value) !== null, {
          message: "startsAt must be an ISO instant with an offset",
        }),
    ),
    staffId: optionalUuid("staffId must be a uuid"),
    anyBarber: z.boolean("anyBarber must be a boolean").nullish(),
  })
  .superRefine((body, ctx) => {
    if (body.staffId !== undefined && body.anyBarber === true) {
      ctx.addIssue({
        code: "custom",
        path: ["anyBarber"],
        message: "use either staffId or anyBarber, not both",
      });
    }

    if (body.staffId === undefined && body.anyBarber === false) {
      ctx.addIssue({
        code: "custom",
        path: ["anyBarber"],
        message: "anyBarber false needs a staffId",
      });
    }
  })
  .transform((body): CreateHoldBody => {
    const result: CreateHoldBody = { serviceId: body.serviceId, startsAt: body.startsAt };
    if (body.additionalServices) result.additionalServices = body.additionalServices;

    if (body.staffId !== undefined) {
      result.staffId = body.staffId;
    } else {
      result.anyBarber = true;
    }

    return result;
  });

export const consentSchema = z.object({
  bookingMessages: z.boolean(),
  marketingMessages: z.boolean().optional(),
});

export const confirmBookingSchema = z.object({
  holdId: z.uuid(),
  manageToken: z.string().trim().min(1).max(200),
  // The OTP is bound to the mobile, so confirm must know which one to check.
  mobile,
  otpCode,
  fullName: z.string().trim().min(1).max(120).optional(),
  // Optional coupon from the confirm step; the server validates and prices it.
  couponCode: z.string().trim().min(1).max(40).optional(),
  consent: consentSchema,
});

export type ConfirmBookingBody = z.infer<typeof confirmBookingSchema>;

/** `POST /api/v1/coupons/validate`: quote a code against a hold. */
export const validateCouponSchema = z.object({
  holdId: z.uuid(),
  code: z.string().trim().min(1).max(40),
});

export type ValidateCouponBody = z.infer<typeof validateCouponSchema>;

/** `POST /api/v1/me/referrals`: a friend's mobile, normalised like booking. */
export const submitReferralSchema = z.object({
  friendMobile: mobile,
});

export type SubmitReferralBody = z.infer<typeof submitReferralSchema>;

/**
 * `POST /api/v1/feedback`: the private rating form. The token is the bearer
 * credential from the A15 link; the rating is 1-5 and the comment optional.
 */
export const submitFeedbackSchema = z.object({
  token: z.string().trim().min(1).max(128),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(MAX_FEEDBACK_COMMENT_LENGTH).optional(),
});

export type SubmitFeedbackBody = z.infer<typeof submitFeedbackSchema>;

/**
 * `POST /api/v1/payments`: which appointment to pay for. The amount, purpose
 * and provider objects are decided by the server; anything else in the body is
 * stripped.
 */
export const initiatePaymentSchema = z.object({
  appointmentId: z.uuid(),
});

export type InitiatePaymentBody = z.infer<typeof initiatePaymentSchema>;

export const rescheduleBookingSchema = z.object({
  // An ISO instant with an offset; the service rejects a zone-less string.
  startsAt: z.string().trim().min(1).max(64),
  staffId: z.uuid().optional(),
});

export type RescheduleBookingBody = z.infer<typeof rescheduleBookingSchema>;

export const cancelBookingSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export type CancelBookingBody = z.infer<typeof cancelBookingSchema>;

const serviceRef = z.string().trim().min(1).max(200);
const instant = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => parseInstant(value) !== null, {
    message: "Use an ISO instant with an explicit offset.",
  });

export const queueStatusQuerySchema = z.object({
  entry: z.uuid().optional(),
  service: serviceRef.optional(),
});

export type QueueStatusQuery = z.infer<typeof queueStatusQuerySchema>;

export const joinQueueSchema = z.object({
  service: serviceRef,
  staffId: z.uuid().optional(),
  mobile,
  name: z.string().trim().min(1).max(120).optional(),
  /**
   * Explicit booking-messages opt-in for this join. Absent/false means "no
   * grant" (and never revokes an existing consent); only `true` grants.
   */
  consentBookingMessages: z.boolean("consentBookingMessages must be a boolean").optional(),
});

export type JoinQueueBody = z.infer<typeof joinQueueSchema>;

export const joinWaitlistSchema = z.object({
  service: serviceRef,
  staffId: z.uuid().optional(),
  mobile,
  name: z.string().trim().min(1).max(120).optional(),
  desiredFrom: instant,
  desiredTo: instant,
  /** Explicit booking-messages opt-in; absent/false means "no grant". */
  consentBookingMessages: z.boolean("consentBookingMessages must be a boolean").optional(),
});

export type JoinWaitlistBody = z.infer<typeof joinWaitlistSchema>;

export const claimWaitlistSchema = z.object({
  claimToken: z.string().trim().min(1).max(200).optional(),
});

export type ClaimWaitlistBody = z.infer<typeof claimWaitlistSchema>;

/**
 * `POST /api/v1/me/session`: prove the mobile with a `session`-purpose code.
 * A booking code does not satisfy this schema's service check, because the OTP
 * service looks up the `session` purpose only.
 */
export const sessionRequestSchema = z.object({ mobile, otpCode });

export type SessionRequestBody = z.infer<typeof sessionRequestSchema>;

/**
 * `PATCH /api/v1/me/preferences`.
 *
 * Both consents are optional, so the UI can change one switch without sending
 * the other. The refine rejects an empty change instead of writing a no-op.
 */
export const updatePreferencesSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, "fullName must not be blank")
      .max(120, "fullName must be at most 120 characters")
      .optional(),
    consents: z
      .object({
        bookingMessages: z.boolean("bookingMessages must be a boolean").optional(),
        marketingMessages: z.boolean("marketingMessages must be a boolean").optional(),
      })
      .optional(),
  })
  .refine(
    (body) =>
      body.fullName !== undefined ||
      body.consents?.bookingMessages !== undefined ||
      body.consents?.marketingMessages !== undefined,
    { message: "Choose a name or a message preference to update." },
  );

export type UpdatePreferencesBody = z.infer<typeof updatePreferencesSchema>;

/**
 * `POST /api/v1/jobs/reconcile-payments` (secret-authenticated).
 *
 * `day` is a shop-calendar date; omitted means yesterday. `refresh` computes
 * a new report instead of replaying the stored one.
 */
export const reconcilePaymentsJobSchema = z.object({
  day: z
    .string()
    .trim()
    .refine(isLocalDate, { message: "day must be a real date, YYYY-MM-DD" })
    .optional(),
  refresh: z.boolean("refresh must be a boolean").optional(),
});

export type ReconcilePaymentsJobBody = z.infer<typeof reconcilePaymentsJobSchema>;

/** Flat `field -> first message` map for the API error body. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";

    if (fields[key] === undefined) {
      fields[key] = issue.message;
    }
  }

  return fields;
}
