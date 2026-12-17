/**
 * Minimal HTTP transport for the messaging adapters (Phase 5 T2).
 *
 * The WhatsApp and Resend adapters both need the same three things: a hard
 * timeout, the raw response text (so a provider error can be read without
 * assuming JSON), and a typed way to say "the request may or may not have
 * reached the provider". This module owns exactly that; each adapter keeps its
 * own payload and error mapping.
 *
 * Nothing here logs. Callers must never put credentials in an error message.
 */

export type HttpOutcome =
  /** A response arrived; `text` is its raw body. */
  | { status: "response"; response: Response; text: string }
  /** The timeout aborted the request; the provider may still have processed it. */
  | { status: "timeout" }
  /** The request threw before a response; the provider may still have processed it. */
  | { status: "network_error" };

export interface FetchWithTimeoutInput {
  fetchImpl: typeof fetch;
  url: string;
  init: Omit<RequestInit, "signal">;
  timeoutMs: number;
}

/**
 * Runs one fetch with an AbortController timeout.
 *
 * A timeout or network error is reported as such instead of thrown: the
 * caller decides whether that is an uncertain send (it is, for messaging) or a
 * retryable failure.
 */
export async function fetchWithTimeout(input: FetchWithTimeoutInput): Promise<HttpOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  try {
    const response = await input.fetchImpl(input.url, { ...input.init, signal: controller.signal });
    const text = await response.text();

    return { status: "response", response, text };
  } catch {
    return controller.signal.aborted ? { status: "timeout" } : { status: "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Parses a JSON body, returning null for empty or malformed text. */
export function parseJsonBody(text: string): unknown {
  if (text.trim().length === 0) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Narrows an unknown value to a plain object. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A non-empty string, or undefined. */
export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Removes a secret from provider text before it can reach a log or the
 * delivery_events row. Provider errors should never echo a token, but a
 * defensive redaction costs nothing.
 */
export function redactSecret(text: string, secret: string): string {
  return secret.length === 0 ? text : text.split(secret).join("[redacted]");
}

/** Caps provider-controlled text so one error cannot flood the delivery log. */
export function truncate(text: string, max = 300): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
