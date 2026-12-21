import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Cookie-based Supabase client for staff authentication (Phase 6).
 *
 * This is the official Next.js App Router integration: `@supabase/ssr` reads
 * and writes the auth session from the request cookies, and `proxy.ts`
 * refreshes the token on every /admin request. Server Components cannot write
 * cookies, so the `setAll` write is best effort there - the proxy is the place
 * that persists a refreshed session.
 *
 * The client uses the anon key like every other request-scoped client, never
 * the service role: staff data is still read through row-level security
 * (docs/SPEC.md §2 rules 2 and 8). Returns null when the environment is not
 * configured, and callers treat that as "sign-in unavailable".
 */
export async function createSupabaseAuthServerClient(): Promise<SupabaseClient | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy refreshes and persists the session instead.
        }
      },
    },
  });
}
