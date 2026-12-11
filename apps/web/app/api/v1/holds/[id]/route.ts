import { releaseHold } from "@/lib/server/holds";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";

/**
 * DELETE /api/v1/holds/[id]
 *
 * Releases a hold (held -> expired). The manage token is required in
 * `Authorization: Bearer <token>` (or `X-Manage-Token`), compared by hash.
 * Rate limiting is applied on hold creation and confirm, not on release.
 */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
  }

  const result = await releaseHold(id, token);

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
