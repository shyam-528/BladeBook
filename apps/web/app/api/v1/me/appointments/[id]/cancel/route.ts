import { accountSession } from "@/lib/server/customer-account";
import { cancelMyAppointment } from "@/lib/server/bookings";
import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";
import { cancelBookingSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/me/appointments/[id]/cancel
 *
 * Body: { reason? } (optional). Authenticated by the customer session token
 * (`Authorization: Bearer <token>`), never by a manage token. The
 * appointment must belong to the signed-in customer; anything else is the same
 * 404 as an unknown id. Cancels any time before the start; inside the free
 * window a paid booking is refunded, after it the response says
 * `late: true` and nothing is refunded by default. Cancelling twice is a
 * success.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = accountSession(request) ?? sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to cancel your booking.");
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

  const limit = await checkMeRequestLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await cancelMyAppointment(token, id, parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data, 200, { "Cache-Control": "private, no-store" });
}
