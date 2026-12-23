import { validateCouponForHold } from "@/lib/server/coupons";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { validateCouponSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/coupons/validate
 *
 * Body: { holdId, code }. Quotes a coupon against a live hold: the code, the
 * hold's server price and "now" decide the discount. Authenticated by that
 * hold's manage token (`Authorization: Bearer <manage token>`), like every
 * other hold endpoint. Writes nothing - confirming re-validates and stores it.
 */
export async function POST(request: Request) {
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = validateCouponSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(400, "VALIDATION_ERROR", "Enter a coupon code.", zodFieldErrors(parsed.error));
  }

  const result = await validateCouponForHold({
    holdId: parsed.data.holdId,
    manageToken: token,
    code: parsed.data.code,
  });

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
