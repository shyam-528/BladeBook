import { jsonError, jsonOk, sessionTokenFrom } from "@/lib/server/http";
import { getMyLoyalty } from "@/lib/server/loyalty";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * GET /api/v1/me/loyalty
 *
 * The signed-in customer's own stamp card: server-computed balance, stamps,
 * lifetime visits, rewards and the recent ledger, plus a referral summary.
 * Authenticated only by the session token; another customer's ledger is never
 * reachable from here.
 */
export async function GET(request: Request) {
  const token = sessionTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "Sign in to see your loyalty card.");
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

  const result = await getMyLoyalty(token);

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
