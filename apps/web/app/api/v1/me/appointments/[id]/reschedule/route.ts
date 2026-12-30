import { accountSession } from "@/lib/server/customer-account";
import { rescheduleMyAppointment } from "@/lib/server/bookings";
import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";
import { rescheduleBookingSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/me/appointments/[id]/reschedule
 *
 * Body: { startsAt, staffId? }. Authenticated by the customer session token
 * (`Authorization: Bearer <token>`), never by a manage token. The
 * appointment must belong to the signed-in customer; anything else is the same
 * 404 as an unknown id. Duration, buffer and price come from the server, and
 * the rules (free window, slot re-validation, exclusion-constraint race) are
 * shared with the manage-token endpoint.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = accountSession(request) ?? sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to change your booking.");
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

  const limit = await checkMeRequestLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await rescheduleMyAppointment(token, id, parsed.data);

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
