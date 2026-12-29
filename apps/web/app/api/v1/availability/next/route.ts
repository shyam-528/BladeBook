import { BOOKING_DAYS } from "@/lib/booking-options";
import { todayKey, addDays } from "@/lib/datetime";
import { getNextAvailability } from "@/lib/server/availability";
import { jsonError, jsonOk } from "@/lib/server/http";
import { availabilityQuerySchema, zodFieldErrors } from "@/lib/server/schemas";

export async function GET(request: Request) {
  const now = new Date();
  const from = todayKey("Asia/Kolkata", now);
  const query = new URL(request.url).searchParams;
  const parsed = availabilityQuerySchema.safeParse({
    service: query.get("service"),
    extra: query.get("extra") ?? undefined,
    staff: query.get("staff") ?? undefined,
    from,
    to: addDays(from, BOOKING_DAYS - 1),
  });
  if (!parsed.success)
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the selected services and barber.",
      zodFieldErrors(parsed.error),
    );
  const result = await getNextAvailability(parsed.data, now);
  if (result.status === "error")
    return jsonError(result.error.status, result.error.code, result.error.message);
  return jsonOk(result.data, 200, { "Cache-Control": "no-store" });
}
