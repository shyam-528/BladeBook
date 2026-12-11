import { rescheduleBooking } from "@/lib/server/bookings";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { checkManageAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { rescheduleBookingSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/bookings/[id]/reschedule
 *
 * Body: { startsAt, staffId? }. Authenticated by the manage token
 * (`Authorization: Bearer <token>` or `X-Manage-Token`), never by OTP.
 * Duration, buffer and price come from the server; a taken slot answers 409
 * with alternatives, and after the free window a 409
 * RESCHEDULE_WINDOW_CLOSED.
 * Rate limited per IP with the manage-attempt bucket.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = rescheduleBookingSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the reschedule request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkManageAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await rescheduleBooking(id, token, parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data);
}
