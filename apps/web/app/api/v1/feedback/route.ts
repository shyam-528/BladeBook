import { jsonError, jsonOk } from "@/lib/server/http";
import { submitFeedback } from "@/lib/server/feedback";
import { checkFeedbackAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { submitFeedbackSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/feedback
 *
 * Body: { token, rating, comment? }. The token is the bearer credential from
 * the A15 private link; no account or session is involved. The answer is the
 * same shape on a first submit and a resubmit (thankYou, alreadySubmitted), so
 * the endpoint never says more about a visit than the token holder can see.
 *
 * Rate limited per IP before the token is hashed and looked up.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = submitFeedbackSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Choose a rating from 1 to 5.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkFeedbackAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await submitFeedback(parsed.data);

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
