import { renderReceiptHtml } from "@/lib/domain/receipt";
import { jsonError, jsonOk, manageTokenFrom } from "@/lib/server/http";
import { getPaymentReceipt } from "@/lib/server/payments";
import { checkMeRequestLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * GET /api/v1/payments/[id]/receipt
 *
 * The payment receipt for one payment (JSON by default, `?format=html` for a
 * printable page), authenticated by its appointment's manage token or the
 * owning customer's session - the same ownership check as the other payment
 * reads. Totals are integer paise from the stored payment and refund rows; the
 * shop is not GST registered, so this is never a GST invoice.
 *
 * Read only: nothing here writes a payment or a refund status.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = manageTokenFrom(request);

  if (token === null) {
    return jsonError(401, "UNAUTHORIZED", "A manage token or session is required.");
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

  const result = await getPaymentReceipt(token, id);

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  const format = new URL(request.url).searchParams.get("format");

  if (format === "html") {
    return new Response(renderReceiptHtml(result.data), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  return jsonOk(result.data);
}
