import { jsonError, jsonOk } from "@/lib/server/http";
import { checkQueueAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { joinWaitlist } from "@/lib/server/queue";
import { joinWaitlistSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/waitlist
 *
 * Body: { service, staffId?, mobile, name?, desiredFrom, desiredTo }.
 * Joining the waitlist does not reserve a chair; A6 offers a freed slot later
 * with a 15-minute claim window. The response includes the claim token once.
 * Rate limited with the queue-attempt bucket.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = joinWaitlistSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the waitlist request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkQueueAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await joinWaitlist(parsed.data, new Date());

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
