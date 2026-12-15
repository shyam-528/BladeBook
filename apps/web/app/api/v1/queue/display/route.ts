import { jsonError, jsonOk } from "@/lib/server/http";
import { getQueueDisplay } from "@/lib/server/queue";

/**
 * GET /api/v1/queue/display
 *
 * The shop screen payload. Ticket numbers and barber display names only:
 * never a customer name, mobile number, service note or price
 * (docs/UX-JOURNEYS.md §5.2). `?service=...` adds the new-walk-in estimate;
 * without it the estimate is null rather than invented.
 */
export async function GET(request: Request) {
  const service = (new URL(request.url).searchParams.get("service") ?? "").trim();
  const result = await getQueueDisplay(service.length === 0 ? undefined : service, new Date());

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  const response = jsonOk(result.data);
  response.headers.set("cache-control", "no-store");

  return response;
}
