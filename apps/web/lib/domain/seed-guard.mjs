/**
 * Pure guard for the demo seed runner.
 *
 * The seed is local-development data only. It must never touch a production
 * database, so every entry point checks this module (or the SQL guard that the
 * runner arms) before writing anything. No I/O here, so it is unit-testable.
 */

/** Default target: the local Supabase database (supabase/config.toml, [db] port). */
export const DEFAULT_LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/** Hostnames that can only mean "this machine". */
export const LOCAL_DATABASE_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

export class SeedGuardError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "SeedGuardError";
  }
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isProductionEnvironment(env = {}) {
  return (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

/**
 * Normalise the hostname: URL keeps IPv6 brackets, we compare without them.
 * @param {URL} url
 * @returns {string}
 */
function hostnameOf(url) {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

/**
 * @param {string | undefined} databaseUrl
 * @returns {URL}
 */
export function parseDatabaseUrl(databaseUrl) {
  if (!databaseUrl) {
    throw new SeedGuardError("refusing to seed: no target database URL was provided");
  }

  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new SeedGuardError("refusing to seed: the target database URL is not a valid URL");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new SeedGuardError(
      `refusing to seed: expected a postgres URL, got "${url.protocol}"`,
    );
  }

  return url;
}

/**
 * @param {string | undefined} databaseUrl
 * @returns {boolean}
 */
export function isLocalDatabaseUrl(databaseUrl) {
  try {
    return LOCAL_DATABASE_HOSTNAMES.has(hostnameOf(parseDatabaseUrl(databaseUrl)));
  } catch {
    return false;
  }
}

/**
 * Throw unless this is a safe local seed target.
 *
 * @param {{ env?: Record<string, string | undefined>, databaseUrl?: string }} [options]
 * @returns {URL} the parsed target URL
 */
export function assertSeedAllowed({ env = {}, databaseUrl = DEFAULT_LOCAL_DATABASE_URL } = {}) {
  if (isProductionEnvironment(env)) {
    throw new SeedGuardError("refusing to seed: NODE_ENV=production");
  }

  const url = parseDatabaseUrl(databaseUrl);
  const host = hostnameOf(url);
  if (!LOCAL_DATABASE_HOSTNAMES.has(host)) {
    const allowed = [...LOCAL_DATABASE_HOSTNAMES].join(", ");
    throw new SeedGuardError(
      `refusing to seed: target host "${host}" is not local (allowed: ${allowed})`,
    );
  }

  return url;
}
