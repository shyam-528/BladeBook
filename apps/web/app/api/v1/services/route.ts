import { connection } from "next/server";
import { CATALOGUE_CACHE_CONTROL, getServiceCatalogue } from "@/lib/server/catalogue";
import { jsonError, jsonOk } from "@/lib/server/http";

/**
 * GET /api/v1/services
 *
 * Published, active services in display order. Read-only and anonymous-safe:
 * row-level security decides what is visible, prices and durations are the
 * database's. Cached briefly for shared caches because the menu is identical
 * for every visitor and changes rarely.
 */
export async function GET() {
  // Cache Components would otherwise prerender this handler at build time and
  // bake in the build machine's (empty) menu. The menu is read per request;
  // the Cache-Control header below lets shared caches absorb the load.
  await connection();

  const result = await getServiceCatalogue();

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
