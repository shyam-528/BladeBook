import { jsonError } from "@/lib/server/http";
import { handleWhatsAppWebhook, verifyWebhookChallenge } from "@/lib/server/whatsapp-webhook";

/**
 * GET/POST /api/v1/webhooks/whatsapp
 *
 * The WhatsApp Cloud API webhook (docs/SPEC.md §11: signatures verified,
 * events de-duplicated).
 *
 * - GET is Meta's verification handshake: echo `hub.challenge` only when
 *   `hub.mode` is `subscribe` and `hub.verify_token` matches
 *   `WHATSAPP_VERIFY_TOKEN`.
 * - POST is read as text and passed on untouched: `X-Hub-Signature-256` is an
 *   HMAC over the exact raw bytes, so the body must not be re-serialised
 *   before verification.
 *
 * Always answers. 200 means handled, duplicate or ignored; 401 a bad
 * signature; 503 a retryable failure so Meta delivers the event again.
 */

export async function GET(request: Request) {
  const url = new URL(request.url);
  const result = verifyWebhookChallenge({
    mode: url.searchParams.get("hub.mode"),
    token: url.searchParams.get("hub.verify_token"),
    challenge: url.searchParams.get("hub.challenge"),
    expectedToken: process.env.WHATSAPP_VERIFY_TOKEN ?? "",
  });

  if (result.status === 200) {
    return new Response(result.challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(
    result.status === 503
      ? "WhatsApp webhook verification is not configured."
      : "Webhook verification failed.",
    { status: result.status },
  );
}

export async function POST(request: Request) {
  let rawBody: string;

  try {
    rawBody = await request.text();
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "The webhook body could not be read.");
  }

  const result = await handleWhatsAppWebhook({
    rawBody,
    signature: request.headers.get("x-hub-signature-256"),
    now: new Date(),
  });

  return Response.json(result.body, { status: result.status });
}
