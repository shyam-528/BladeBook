import { jsonError, jsonOk } from "@/lib/server/http";
import { runDueAutomationScan } from "@/lib/server/automation-scan";
import { jobSecretFrom, jobSecretsMatch } from "@/lib/server/job-auth";
import { runOutboxWorker } from "@/lib/server/outbox-worker";
import { checkOutboxRunnerLimit, clientIp } from "@/lib/server/rate-limit";

/**
 * POST /api/v1/jobs/run
 *
 * Internal scheduler entrypoint (docs/SPEC.md §11 "Internal: jobs/run
 * (secret-protected)"). pg_cron (or a developer) calls it once a minute; it
 * runs the due-automation scan (A2/A3) and then the outbox worker once:
 * `{ scan: { scannedAt, reminders }, outbox: { claimed, sent, ... } }`.
 *
 * - Authentication: `Authorization: Bearer <JOB_RUNNER_SECRET>` or
 *   `X-Job-Secret: <JOB_RUNNER_SECRET>`, compared in constant time. Missing or
 *   wrong is a 401; no configured secret is a 503 (fail closed).
 * - Rate limited per IP after authentication with its own hourly bucket, sized
 *   for one run a minute.
 * - The body is ignored. The scan enqueues due reminders idempotently (unique
 *   dedupe keys), then the drain claims and sends rows due now, so a reminder
 *   due in this minute can go out in the same pass.
 * - Safe to call concurrently: the scan inserts at most one row per message key
 *   and the claim uses FOR UPDATE SKIP LOCKED, so a row is sent at most once.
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

  const now = new Date();
  const scan = await runDueAutomationScan({ now });

  if (scan.status === "error") {
    return jsonError(
      scan.error.status,
      scan.error.code,
      scan.error.message,
      scan.error.details,
    );
  }

  const result = await runOutboxWorker({ now });

  if (result.status === "error") {
    return jsonError(
      result.error.status,
      result.error.code,
      result.error.message,
      result.error.details,
    );
  }

  return jsonOk({ scan: scan.data, outbox: result.data });
}
