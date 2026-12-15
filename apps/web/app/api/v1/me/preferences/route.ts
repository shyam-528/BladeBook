import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { getMyPreferences, updateMyPreferences } from "@/lib/server/me";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";
import { updatePreferencesSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * GET /api/v1/me/preferences
 *
 * The signed-in customer's name and the two message consents, with the
 * timestamps of the last change. A missing consent row reads as "not granted",
 * never as an invented preference.
 *
 * PATCH /api/v1/me/preferences
 *
 * Body: { fullName?, consents?: { bookingMessages?, marketingMessages? } }.
 * Each consent is stored in its own row with `granted_at`/`revoked_at`, and the
 * two consents never affect each other (docs/SPEC.md §2 rule 4). Authenticated
 * by the session token only.
 */
export async function GET(request: Request) {
  const token = sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to see your preferences.");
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

  const result = await getMyPreferences(token);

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

export async function PATCH(request: Request) {
  const token = sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to change your preferences.");
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = updatePreferencesSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the preference request body.",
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

  const result = await updateMyPreferences(token, parsed.data);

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
