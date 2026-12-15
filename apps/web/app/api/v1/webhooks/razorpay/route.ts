import { jsonError } from "@/lib/server/http";
import { handleRazorpayWebhook } from "@/lib/server/payments-webhook";

/**
 * POST /api/v1/webhooks/razorpay
 *
 * The Razorpay webhook endpoint (docs/SPEC.md §11: signatures verified, events
 * de-duplicated). The body is read as text and passed on untouched: the
 * signature is HMAC-SHA256 over the exact raw bytes, so it must be verified
 * before (and never after re-serialising) the JSON is parsed.
 *
 * No rate limiting is applied on purpose: the provider signature is the
 * authentication, and throttling Razorpay's legitimate retries would drop
 * payment confirmations.
 *
 * Always answers JSON. 200 means handled, duplicate or ignored; 401 a bad
 * signature; 503 a retryable failure so Razorpay delivers the event again.
 */

export async function POST(request: Request) {
  let rawBody: string;

  try {
    rawBody = await request.text();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "The webhook body could not be read.");
  }

  const result = await handleRazorpayWebhook({
    rawBody,
    signature: request.headers.get("x-razorpay-signature"),
    eventId: request.headers.get("x-razorpay-event-id"),
    now: new Date(),
  });

  return Response.json(result.body, { status: result.status });
}
