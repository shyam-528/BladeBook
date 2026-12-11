/**
 * JSON response helpers for /api/v1.
 *
 * Success: `{ "data": ... }`
 * Failure: `{ "error": { "code", "message", "details"? } }`
 *
 * No secret (service role key, manage token beyond its own response) is ever
 * put in these bodies.
 */

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function jsonOk<T>(data: T, status = 200): Response {
  return Response.json({ data }, { status });
}

/** Manage token from `Authorization: Bearer <token>` or `X-Manage-Token`. */
export function manageTokenFrom(request: Request): string | null {
  const header = request.headers.get("authorization");

  if (header !== null) {
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    const token = match?.[1]?.trim() ?? "";

    if (token.length > 0) {
      return token;
    }
  }

  const fallback = (request.headers.get("x-manage-token") ?? "").trim();

  return fallback.length > 0 ? fallback : null;
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  const body: ApiErrorBody =
    details === undefined ? { error: { code, message } } : { error: { code, message, details } };

  return Response.json(body, { status });
}
