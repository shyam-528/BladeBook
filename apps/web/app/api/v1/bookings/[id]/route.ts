import { getBooking } from "@/lib/server/bookings";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";

/**
 * GET /api/v1/bookings/[id]
 *
 * Returns the booking when the manage token matches its stored hash. A wrong
 * token is answered exactly like an unknown id, so the endpoint is not an
 * oracle. Reschedule and cancel live in T4.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
  }

  const result = await getBooking(id, token);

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
