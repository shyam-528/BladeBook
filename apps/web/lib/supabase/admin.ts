import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only Supabase client authenticated with the service role key.
 *
 * The service role bypasses row-level security, so this module may only run on
 * the server: route handlers, server components and jobs (docs/SPEC.md §2
 * rules 2 and 8). The key is read from `SUPABASE_SERVICE_ROLE_KEY`, never from a
 * `NEXT_PUBLIC_` variable, so it is never inlined into a client bundle.
 *
 * The `server-only` package is not installed (no new dependencies in Phase 3),
 * so the guard is a runtime check: a client component that imports this module
 * evaluates it in the browser, where `window` exists, and gets an immediate
 * error instead of a silently bundled key. Add the `server-only` package later
 * for a build-time guarantee. See also docs/BACKLOG.md.
 */

if (typeof window !== "undefined") {
  throw new Error(
    "lib/supabase/admin.ts is server-only. Do not import it from a client component; use lib/supabase/server.ts for public reads instead.",
  );
}

/**
 * The service-role client, or null when the environment is not configured.
 * Callers treat null as "booking is unavailable" rather than crashing.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    return null;
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
