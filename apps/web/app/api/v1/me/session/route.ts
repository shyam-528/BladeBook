import { jsonError, jsonOk } from "@/lib/server/http";
import { checkSessionAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { sessionRequestSchema, zodFieldErrors } from "@/lib/server/schemas";
import { createSession } from "@/lib/server/session";

/**
 * POST /api/v1/me/session
 *
 * Body: { mobile, otpCode }. The code must have been requested with
 * `POST /api/v1/otp { mobile, purpose: "session" }`, so a booking code cannot
 * be replayed as a sign-in. A successful sign-in returns a short-lived signed
 * bearer token (`Authorization: Bearer <token>` on /api/v1/me/*), its expiry
 * and the customer's name. The token never contains the mobile number.
 *
 * No account and no password. Rate limited per IP with the session-attempt
 * bucket (10 per hour by default).
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = sessionRequestSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the sign-in request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkSessionAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await createSession(parsed.data);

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
