import { createHold } from "@/lib/server/holds";
import { jsonError, jsonOk } from "@/lib/server/http";
import { checkBookingAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { createHoldSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/holds
 *
 * Body: { serviceId, additionalServices?, startsAt, staffId? | anyBarber? }.
 * Price, duration and the assigned barber come from the server. Returns the
 * hold with its expiry and a manage token (shown once, stored hashed).
 * A taken slot answers 409 with alternative starts.
 *
 * Rate limited: 10 attempts per IP per hour by default (shared with confirm).
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }

  const parsed = createHoldSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the hold request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkBookingAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await createHold(parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data, 201);
}
