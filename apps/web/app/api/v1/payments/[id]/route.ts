import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { getPaymentById } from "@/lib/server/payments";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * GET /api/v1/payments/[id]
 *
 * The stored payment status for one payment, authenticated by its
 * appointment's manage token or the owning customer's session. Read only: the
 * status comes from the database, which only the verified webhook updates.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token or session is required.");
  }

  const limit = await checkMeRequestLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(limit.error.status, limit.error.code, limit.error.message, limit.error.details);
  }

  const result = await getPaymentById(token, id);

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
