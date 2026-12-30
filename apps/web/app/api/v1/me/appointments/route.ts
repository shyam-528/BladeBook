import { accountSession } from "@/lib/server/customer-account";
import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { getMyAppointments } from "@/lib/server/me";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * GET /api/v1/me/appointments
 *
 * The signed-in customer's upcoming and past appointments with service names,
 * times, status and server prices. Authenticated only by the session token
 * (`Authorization: Bearer <token>`), never by a mobile number in the query.
 * Manage tokens are deliberately absent: they stay per booking and are only
 * ever stored hashed.
 */
export async function GET(request: Request) {
  const token = accountSession(request) ?? sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to see your bookings.");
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

  const result = await getMyAppointments(token);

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
