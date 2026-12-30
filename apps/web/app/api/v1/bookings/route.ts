import { accountSession } from "@/lib/server/customer-account";
import { ACCOUNT_HEADER } from "@/lib/customer-account";
import { requireSession } from "@/lib/server/session";
import type { CustomerDetails } from "@/lib/data/booking";
import { confirmBooking } from "@/lib/server/bookings";
import { jsonError, jsonOk } from "@/lib/server/http";
import { checkBookingAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { confirmBookingSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/bookings
 *
 * Body: { holdId, manageToken, mobile, consent, fullName?, couponCode? }.
 * Confirms a live hold: the token hash, hold status and expiry
 * are all re-checked on the server. A coupon code is validated and priced on
 * the server before it is stored. A retry returns the same booking.
 * Rate limited: 10 attempts per IP per hour by default (shared with hold creation).
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = confirmBookingSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the booking request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkBookingAttemptLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  let account: CustomerDetails | undefined;
  if (request.headers.has(ACCOUNT_HEADER)) {
    const token = accountSession(request);
    const session = token && (await requireSession(token));
    if (
      !session ||
      session.status !== "ok" ||
      session.data.customer.mobile !== parsed.data.mobile
    ) {
      return jsonError(401, "SESSION_INVALID", "Sign in again before booking.");
    }
    account = session.data.customer;
  }
  const result = await confirmBooking(account ? { ...parsed.data, account } : parsed.data);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  const booking = account
    ? { ...result.data, manageToken: undefined, savedToAccount: true }
    : result.data;
  return jsonOk(booking, 201, { "Cache-Control": "private, no-store" });
}
