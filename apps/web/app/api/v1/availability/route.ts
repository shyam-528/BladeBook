import { getAvailability } from "@/lib/server/availability";
import { jsonError, jsonOk } from "@/lib/server/http";
import { parseAvailabilityQuery } from "@/lib/server/validation";

/**
 * GET /api/v1/availability
 *
 * Query: service (slug or id, required), date or from+to (max 31 days),
 * staff (uuid, optional).
 *
 * Returns slots per barber plus the any-barber combined list. Every value is
 * computed on the server from database rows; the request never carries a
 * duration or price. Rate limiting is planned for T3 and is not applied here.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = parseAvailabilityQuery(url.searchParams);

  if (!parsed.ok) {
    return jsonError(400, "VALIDATION_ERROR", parsed.message, parsed.fields);
  }

  const result = await getAvailability(parsed.value);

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
