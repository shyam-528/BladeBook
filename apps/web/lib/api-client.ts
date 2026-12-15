/**
 * Small fetch wrapper for the browser-side booking UI.
 *
 * The API answers `{ data }` on success and `{ error: { code, message,
 * details? } }` on failure (lib/server/http.ts). This module only transports
 * and unwraps that envelope: no price, duration or availability is ever
 * derived here - every value comes from the server (docs/SPEC.md §2 rule 2).
 */

export type ApiFailure = {
  ok: false;
  /** 0 when the request never reached the server (offline, aborted). */
  status: number;
  code: string;
  message: string;
  details?: unknown;
};

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the documented error body without trusting its shape. */
function toFailure(status: number, body: unknown): ApiFailure {
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  const code = typeof error?.code === "string" ? error.code : "UNKNOWN_ERROR";
  const message = typeof error?.message === "string" ? error.message : "";

  return error?.details === undefined
    ? { ok: false, status, code, message }
    : { ok: false, status, code, message, details: error.details };
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);

  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let response: Response;

  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    return { ok: false, status: 0, code: "NETWORK_ERROR", message: "" };
  }

  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    return toFailure(response.status, body);
  }

  if (!isRecord(body) || !("data" in body)) {
    return { ok: false, status: response.status, code: "INVALID_RESPONSE", message: "" };
  }

  return { ok: true, data: body.data as T };
}

export function apiGet<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { ...init, method: "GET" });
}

export function apiPost<T>(
  path: string,
  body: unknown,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { ...init, method: "POST", body: JSON.stringify(body) });
}

export function apiPatch<T>(
  path: string,
  body: unknown,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { ...init, method: "PATCH", body: JSON.stringify(body) });
}

export function apiDelete<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { ...init, method: "DELETE" });
}

/** Authorization header for a manage, queue or session token. */
export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

/** True when the failure means the session or link is no longer valid. */
export function isUnauthorized(failure: ApiFailure): boolean {
  return failure.status === 401;
}
