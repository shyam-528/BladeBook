import { connection } from "next/server";
import { CATALOGUE_CACHE_CONTROL, getStaffCatalogue } from "@/lib/server/catalogue";
import { jsonError, jsonOk } from "@/lib/server/http";

/**
 * GET /api/v1/staff
 *
 * Bookable staff from the public staff view, each with the published service
 * ids they perform. Read-only and anonymous-safe, with the same short shared
 * cache as the service menu.
 */
export async function GET() {
  // Same as /api/v1/services: never bake a build-time staff snapshot.
  await connection();

  const result = await getStaffCatalogue();

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data, 200, { "Cache-Control": CATALOGUE_CACHE_CONTROL });
}
