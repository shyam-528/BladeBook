import { jsonError } from "@/lib/server/http";

// Local ingress budget. Check the actual stream even without Content-Length.
const MAX_BYTES = 1024 * 1024;

function tooLarge() {
  return jsonError(413, "PAYLOAD_TOO_LARGE", "The webhook body is too large.");
}

export async function readWebhookBody(request: Request): Promise<string | Response> {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return tooLarge();
  if (!request.body) return "";

  try {
    const reader = request.body.getReader();
    // Preserve even a leading BOM so re-encoding for signature checks is lossless.
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let bytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) {
          void reader.cancel().catch(() => {});
          return tooLarge();
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "The webhook body could not be read.");
  }
}
