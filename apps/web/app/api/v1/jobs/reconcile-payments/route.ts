import { createHash, timingSafeEqual } from "node:crypto";
import { jsonError, jsonOk } from "@/lib/server/http";
import { runPaymentReconciliation } from "@/lib/server/reconcile";
import { checkJobRunnerLimit, clientIp } from "@/lib/server/rate-limit";
import { reconcilePaymentsJobSchema, zodFieldErrors } from "@/lib/server/schemas";

/**
 * POST /api/v1/jobs/reconcile-payments
 *
 * Internal, secret-protected daily reconciliation (docs/SPEC.md §11
 * "Internal: jobs/run (secret-protected)"). Body (optional):
 * `{ day?: "YYYY-MM-DD", refresh?: boolean }`.
 *
 * - Authentication: `Authorization: Bearer <JOB_RUNNER_SECRET>` or
 *   `X-Job-Secret: <JOB_RUNNER_SECRET>`, compared in constant time. Missing or
 *   wrong is a 401; no configured secret is a 503 (fail closed, like the
 *   payment provider).
 * - Rate limited per IP after authentication, so a leaked secret is not a
 *   free API but an unauthenticated caller never reaches the database.
 * - Idempotent per day: re-running without `refresh` returns the stored report
 *   and appends no audit row. Provider failure is a 503 and stores nothing.
 * - Read-only for money: it never changes a payment or refund.
 */

const JOB_SECRET_HEADER = "x-job-secret";

function jobSecretFrom(request: Request): string | null {
  const authorization = (request.headers.get("authorization") ?? "").trim();
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim() ?? "";

  if (bearer.length > 0) {
    return bearer;
  }

  const header = (request.headers.get(JOB_SECRET_HEADER) ?? "").trim();

  return header.length > 0 ? header : null;
}

/**
 * Constant-time secret comparison. Both values are hashed first, so the
 * comparison is over two fixed-length digests and leaks neither the length
 * nor the content of the configured secret.
 */
function secretsMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}

export async function POST(request: Request) {
  const expected = (process.env.JOB_RUNNER_SECRET ?? "").trim();

  if (expected.length === 0) {
    return jsonError(503, "JOB_UNAVAILABLE", "The job runner is not configured.");
  }

  const provided = jobSecretFrom(request);

  if (provided === null || !secretsMatch(provided, expected)) {
    return jsonError(401, "UNAUTHORIZED", "A valid job runner secret is required.");
  }

  let body: unknown = {};

  try {
    const text = await request.text();

    if (text.trim().length > 0) {
      body = JSON.parse(text);
    }
  } catch {
    return jsonError(400, "VALIDATION_ERROR", "Request body must be valid JSON.");
  }

  const parsed = reconcilePaymentsJobSchema.safeParse(body);

  if (!parsed.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Check the reconciliation request body.",
      zodFieldErrors(parsed.error),
    );
  }

  const limit = await checkJobRunnerLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await runPaymentReconciliation({
    ...(parsed.data.day === undefined ? {} : { day: parsed.data.day }),
    ...(parsed.data.refresh === undefined ? {} : { refresh: parsed.data.refresh }),
    now: new Date(),
  });

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk(result.data);
}
