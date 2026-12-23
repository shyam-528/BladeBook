import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { submitReferral } from "@/lib/server/loyalty";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";
import { submitReferralSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/me/referrals
 *
 * Body: { friendMobile }. A signed-in customer submits a friend's mobile.
 * The answer is deliberately the same whether that number is new, already a
 * customer or already referred - the endpoint must not be an enumeration
 * oracle. Credits happen later, only after the friend's first paid visit.
 */
export async function POST(request: Request) {
  const token = sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to refer a friend.");
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = submitReferralSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Enter a valid Indian mobile number.",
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

  const result = await submitReferral(token, parsed.data);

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
