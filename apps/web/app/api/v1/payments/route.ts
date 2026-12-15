import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { initiatePaymentForAppointment } from "@/lib/server/payments";
import { checkBookingAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { initiatePaymentSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/payments
 *
 * Body: { appointmentId }. Starts (or resumes) the payment for that
 * appointment, authenticated by the appointment's manage token or the owning
 * customer's session token (`Authorization: Bearer`). The amount is decided on
 * the server; the response carries the provider's hosted link, never a
 * "paid" state. Rate limited like booking attempts.
 */
export async function POST(request: Request) {
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token or session is required.");
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = initiatePaymentSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the payment request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkBookingAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(limit.error.status, limit.error.code, limit.error.message, limit.error.details);
  }

  const result = await initiatePaymentForAppointment(token, parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data, result.data.created ? 201 : 200);
}
