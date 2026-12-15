import { getQueueStatus, joinQueue } from "@/lib/server/queue";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { checkQueueAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { joinQueueSchema, queueStatusQuerySchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * GET /api/v1/queue
 *
 * Public shop status: open/closed, who is being served (ticket + barber) and
 * how many are waiting. `?service=...` adds the estimate for a new walk-in.
 * `?entry=<id>` adds that entry's position and requires its access token in
 * `Authorization: Bearer <token>` (or `X-Manage-Token`).
 *
 * POST /api/v1/queue
 *
 * Body: { service, staffId?, mobile, name? }. Price and duration come from the
 * catalogue; the position and estimate come from the server engine. The
 * canonical mobile is the idempotency signal, so a second active join answers
 * 409 instead of creating a duplicate place in line.
 *
 * Rate limited with the queue-attempt bucket (10 per IP per hour by default).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = queueStatusQuerySchema.safeParse(Object.fromEntries(url.searchParams));

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the queue query parameters.",
      zodFieldErrors(parsed.error),
    );
  }

  const accessToken = manageTokenFrom(request);
  const result = await getQueueStatus(
    {
      ...(parsed.data.entry === undefined ? {} : { entryId: parsed.data.entry }),
      ...(parsed.data.service === undefined ? {} : { serviceRef: parsed.data.service }),
      ...(accessToken === null ? {} : { accessToken }),
    },
    new Date(),
  );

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

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = joinQueueSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the queue request body.",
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

  const result = await joinQueue(parsed.data, new Date());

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
