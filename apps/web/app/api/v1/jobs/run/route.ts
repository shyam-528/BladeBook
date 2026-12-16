import { jsonError, jsonOk } from "@/lib/server/http";
import { jobSecretFrom, jobSecretsMatch } from "@/lib/server/job-auth";
import { runOutboxWorker } from "@/lib/server/outbox-worker";
import { checkOutboxRunnerLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * POST /api/v1/jobs/run
 *
 * Internal scheduler entrypoint (docs/SPEC.md §11 "Internal: jobs/run
 * (secret-protected)"). pg_cron (or a developer) calls it; it runs the outbox
 * worker once and returns its summary:
 * `{ claimed, sent, skipped, deferred, retried, failed, recovered }`.
 *
 * - Authentication: `Authorization: Bearer <JOB_RUNNER_SECRET>` or
 *   `X-Job-Secret: <JOB_RUNNER_SECRET>`, compared in constant time. Missing or
 *   wrong is a 401; no configured secret is a 503 (fail closed).
 * - Rate limited per IP after authentication with its own hourly bucket, sized
 *   for one run a minute.
 * - The body is ignored. Time-based automation scanning (A2/A3 due rows) is a
 *   later task; the worker only drains rows already in the outbox.
 * - Safe to call concurrently: the claim uses FOR UPDATE SKIP LOCKED and a row
 *   is sent at most once.
 */

export async function POST(request: Request) {
  const expected = (process.env.JOB_RUNNER_SECRET ?? "").trim();

  if (expected.length === 0) {
    return jsonError(503, "JOB_UNAVAILABLE", "The job runner is not configured.");
  }

  const provided = jobSecretFrom(request);

  if (provided === null || !jobSecretsMatch(provided, expected)) {
    return jsonError(401, "UNAUTHORIZED", "A valid job runner secret is required.");
  }

  const limit = await checkOutboxRunnerLimit(clientIp(request));

  if (limit.status === "error") {
    return jsonError(
      limit.error.status,
      limit.error.code,
      limit.error.message,
      limit.error.details,
    );
  }

  const result = await runOutboxWorker({ now: new Date() });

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
