/**
 * Demo seed runner: local Supabase stack only.
 *
 * Why not plain `supabase/seed.sql` + `[db.seed] enabled = true`? The Supabase
 * CLI would then run the seed on any `supabase db reset`, including a reset
 * pointed at a linked hosted project. Instead:
 *   1. this runner checks NODE_ENV and the target URL (localhost only),
 *   2. it executes `supabase/seed.sql` through psql inside the local database
 *      container and sets `app.seed_allowed = 'local'` in that same session,
 *   3. the SQL file refuses to run unless that flag is present, so even a
 *      manual `psql -f supabase/seed.sql` on production writes nothing.
 *
 * Usage (from the repository root, after `pnpm db:start` and `pnpm db:reset`):
 *   pnpm db:seed
 * Optional: SEED_DATABASE_URL overrides the URL only for the guard; the seed
 * always executes against the local Supabase container.
 */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertSeedAllowed,
  DEFAULT_LOCAL_DATABASE_URL,
  SeedGuardError,
} from "../apps/web/lib/domain/seed-guard.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const servicesOnly = process.argv.includes("--services-only");
const seedFiles = servicesOnly ? ["demo-services.sql"] : ["seed.sql", "demo-services.sql"];
const configFile = path.join(repoRoot, "supabase", "config.toml");

/** @returns {Promise<string>} the local database container name */
async function localDatabaseContainer() {
  const config = await readFile(configFile, "utf8");
  const projectId = /^\s*project_id\s*=\s*"([^"]+)"/m.exec(config)?.[1];
  if (!projectId) {
    throw new Error(`could not read project_id from ${configFile}`);
  }
  return `supabase_db_${projectId}`;
}

/** @param {string} message */
function fail(message) {
  console.error(`seed: ${message}`);
  process.exit(1);
}

const databaseUrl = process.env.SEED_DATABASE_URL ?? DEFAULT_LOCAL_DATABASE_URL;
try {
  assertSeedAllowed({ env: process.env, databaseUrl });
} catch (error) {
  if (error instanceof SeedGuardError) {
    fail(error.message);
  }
  throw error;
}

const [scripts, container] = await Promise.all([
  Promise.all(seedFiles.map((file) => readFile(path.join(repoRoot, "supabase", file), "utf8"))),
  localDatabaseContainer(),
]);

// psql runs -c and -f in the order given, in one session: the flag is set
// before the seed file is read from stdin.
const child = spawn(
  "docker",
  [
    "exec",
    "-i",
    container,
    "psql",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    "set app.seed_allowed = 'local'",
    "-f",
    "-",
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
);

child.stdin.on("error", (error) => {
  // A closed pipe means psql stopped early; its exit code below is the real
  // signal. Surface anything else without crashing on an unhandled error.
  if (error.code !== "EPIPE") {
    console.error(`seed: could not write to psql: ${error.message}`);
  }
});
child.stdin.end(scripts.join("\n"));

const exitCode = await new Promise((resolve) => {
  child.on("close", (code) => resolve(code ?? 1));
  child.on("error", (error) => {
    console.error(`seed: could not run docker: ${error.message}`);
    resolve(1);
  });
});

if (exitCode !== 0) {
  fail(`seed failed with exit code ${exitCode}`);
}
console.log(servicesOnly ? "Local demo services checked" : "Local demo data loaded");
