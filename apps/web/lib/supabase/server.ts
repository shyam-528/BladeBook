import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-side Supabase client for the public storefront.
 *
 * Uses the anon key only - never the service role key - so every query runs
 * under row-level security (docs/SPEC.md §2 rules 2 and 8). This module is for
 * server components and server code only; do not import it from a client
 * component.
 *
 * Environment variables are read at call time. When they are missing the
 * client is null and callers render empty states instead of crashing
 * (docs/UX-JOURNEYS.md §1.6).
 */
// One client per (url, key) pair, shared by every request in the process; see
// the same cache in admin.ts. Only production caches, so tests can swap mocks.
const CACHE_CLIENTS = process.env.NODE_ENV === "production";

let cachedServer: { key: string; client: SupabaseClient } | null = null;

export function getSupabaseServerClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return null;
  }

  const key = `${url}\n${anonKey}`;

  if (CACHE_CLIENTS && cachedServer?.key === key) {
    return cachedServer.client;
  }

  const client = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  if (CACHE_CLIENTS) {
    cachedServer = { key, client };
  }

  return client;
}

/** Auth mutates the client session. Never sign a user into the shared storefront client. */
export function createLoginClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key
    ? createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;
}
