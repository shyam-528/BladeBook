import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Authentication for the internal job endpoints (docs/SPEC.md §11 "Internal:
 * jobs/run (secret-protected)").
 *
 * Shared by /api/v1/jobs/run and /api/v1/jobs/reconcile-payments. The secret is
 * `JOB_RUNNER_SECRET`, read on the server only; callers fail closed with 503
 * when it is not configured.
 */

const JOB_SECRET_HEADER = "x-job-secret";

/** `Authorization: Bearer <secret>` first, then `X-Job-Secret`. */
export function jobSecretFrom(request: Request): string | null {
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
export function jobSecretsMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}
