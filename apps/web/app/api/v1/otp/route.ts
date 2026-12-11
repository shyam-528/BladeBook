import { jsonError, jsonOk } from "@/lib/server/http";
import { requestOtp } from "@/lib/server/otp";
import { clientIp } from "@/lib/server/rate-limit";
import { otpRequestSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/otp
 *
 * Body: { mobile }.
 * Sends (fake sender until Phase 5) a 6-digit code. Only its hash is stored.
 * Limited to 3 requests per mobile and per IP per hour by default.
 * `devCode` appears in the response only when NODE_ENV=development.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = otpRequestSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the OTP request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const result = await requestOtp({ mobile: parsed.data.mobile, ip: clientIp(request) });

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
