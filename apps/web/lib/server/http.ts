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

export function jsonOk<T>(data: T, status = 200, headers?: HeadersInit): Response {
  return Response.json({ data }, headers === undefined ? { status } : { status, headers });
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");

  if (header === null) {
    return null;
  }

  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim() ?? "";

  return token.length > 0 ? token : null;
}

/** Manage token from `Authorization: Bearer <token>` or `X-Manage-Token`. */
export function manageTokenFrom(request: Request): string | null {
  const token = bearerToken(request);

  if (token !== null) {
    return token;
  }

  const fallback = (request.headers.get("x-manage-token") ?? "").trim();

  return fallback.length > 0 ? fallback : null;
}

/**
 * Customer session token from `Authorization: Bearer <token>` only.
 *
 * Deliberately not `X-Manage-Token`: a per-booking manage token must never be
 * accepted as an account-wide session (Phase 3 T6). A manage token sent here
 * fails signature verification and gets the same 401 as an expired session.
 */
export function sessionTokenFrom(request: Request): string | null {
  return bearerToken(request);
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  const body: ApiErrorBody =
    details === undefined ? { error: { code, message } } : { error: { code, message, details } };

  const response = Response.json(body, { status });
  if (status === 429 && typeof details === "object" && details && "retryAfterSeconds" in details) {
    const seconds = details.retryAfterSeconds;
    if (typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0) {
      response.headers.set("Retry-After", String(seconds));
    }
  }
  return response;
}
