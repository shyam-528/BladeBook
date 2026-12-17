import { getBookingCalendar } from "@/lib/server/booking-calendar";
import { jsonError } from "@/lib/server/http";
import { checkManageAttemptLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * GET /api/v1/bookings/[id]/calendar.ics?token=<manage token>
 *
 * The calendar file A1 links to. The manage token authenticates it (there is
 * no session on a link opened from WhatsApp); a wrong token is a 404, like an
 * unknown id. Returns text/calendar as a download, never JSON.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = new URL(request.url).searchParams.get("token") ?? "";

  if (token.trim().length === 0) {
    return jsonError(401, "UNAUTHORIZED", "A manage token is required.");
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

  const result = await getBookingCalendar({ id, token: token.trim(), now: new Date() });

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return new Response(result.data.ics, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="${result.data.filename}"`,
      "cache-control": "private, no-store",
    },
  });
}
