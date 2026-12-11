import { z } from "zod";
import { normalizeIndianMobile } from "@/lib/server/validation";

/**
 * Zod request schemas for the Phase 3 T3 routes.
 *
 * Objects strip unknown keys by default, so client-supplied price, duration,
 * status or customer fields never reach a service (docs/SPEC.md §2 rule 2).
 * T2's hand-written parsers stay as they are; new routes use these.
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

export const otpRequestSchema = z.object({ mobile });

export type OtpRequestBody = z.infer<typeof otpRequestSchema>;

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
  consent: consentSchema,
});

export type ConfirmBookingBody = z.infer<typeof confirmBookingSchema>;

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
