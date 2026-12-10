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
export function getSupabaseServerClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return null;
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
