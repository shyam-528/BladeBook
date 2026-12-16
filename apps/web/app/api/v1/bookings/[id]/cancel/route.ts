import { cancelBooking } from "@/lib/server/bookings";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { checkManageAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { cancelBookingSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/bookings/[id]/cancel
 *
 * Body: { reason? } (optional). Authenticated by the manage token
 * (`Authorization: Bearer <token>` or `X-Manage-Token`), never by OTP.
 * Cancels any time before the start; inside the free window a paid booking is
 * refunded, after it the response says `late: true` and nothing is refunded by
 * default. Cancelling twice is a success. Rate limited per IP with the
 * manage-attempt bucket.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
  }

  const text = await request.text();
  let body: unknown = {};

  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
    }
  }

  const parsed = cancelBookingSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the cancel request body.",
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

  const result = await cancelBooking(id, token, parsed.data);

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
