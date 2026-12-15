import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { checkPaymentCallback } from "@/lib/server/payments";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * POST /api/v1/payments/[id]/callback-check
 *
 * Asks the provider what it thinks of this payment and returns it. It is
 * deliberately read-only: nothing is persisted and the payment status in the
 * database stays whatever the verified webhook wrote. The response always has
 * `confirmed: false` - a browser redirect is never proof of payment
 * (docs/SPEC.md §2 rule 6).
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token or session is required.");
  }

  const limit = await checkMeRequestLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(limit.error.status, limit.error.code, limit.error.message, limit.error.details);
  }

  const result = await checkPaymentCallback(token, id);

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
