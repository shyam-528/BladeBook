import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { checkManageAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { claimWaitlist } from "@/lib/server/queue";
import { claimWaitlistSchema, zodFieldErrors } from "@/lib/server/schemas";
import { isUuid } from "@/lib/server/validation";

/**
 * POST /api/v1/waitlist/[id]/claim
 *
 * Authenticated by the claim token from `POST /api/v1/waitlist`, sent as
 * `Authorization: Bearer <token>` (or `X-Manage-Token`, or `claimToken` in the
 * body). `offered -> claimed` is one conditional update, so two claims cannot
 * both take the offer. On success the offered hold becomes a confirmed booking
 * and its manage token is returned. The claim is idempotent: a retry returns
 * the same booking and the same token instead of a 409.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  if (!isUuid(id)) {
    return jsonError(400, "VALIDATION_ERROR", "The waitlist id must be a uuid.");
  }

  const text = await request.text();
  let body: unknown = {};

  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
    }
  }

  const parsed = claimWaitlistSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the claim request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const headerToken = manageTokenFrom(request);
  const token = headerToken ?? parsed.data.claimToken ?? null;

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A claim token is required.");
  }

  const limit = await checkManageAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await claimWaitlist(id, token, new Date());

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
