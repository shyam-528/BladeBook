import { getAvailability } from "@/lib/server/availability";
import { jsonError, jsonOk } from "@/lib/server/http";
import { availabilityQuerySchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * GET /api/v1/availability
 *
 * Query: service (slug or id, required), date or from+to (max 31 days),
 * extra (other service IDs, comma separated), staff (uuid, optional).
 *
 * Returns slots per barber plus the any-barber combined list. Every value is
 * computed on the server from database rows; the request never carries a
 * duration or price. The query is validated by the shared Zod schema.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = availabilityQuerySchema.safeParse(Object.fromEntries(url.searchParams));

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the availability query parameters.",
      zodFieldErrors(parsed.error),
    );
  }

  const result = await getAvailability(parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data, 200, { "Cache-Control": "no-store" });
}
