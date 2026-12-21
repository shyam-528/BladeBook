import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { adminRedirectTarget } from "@/lib/admin/routing";

/**
 * Admin session refresh and optimistic redirect (Next.js Proxy, formerly
 * Middleware). Official `@supabase/ssr` cookie pattern:
 *
 * - `getClaims()` verifies the access token (and refreshes it when it is close
 *   to expiry). Never `getSession()`: it trusts the cookie without checking it.
 * - Refreshed cookies are copied onto the request (so Server Components see
 *   them) and onto the response (so the browser replaces the old ones).
 * - Only requests without a verified session are redirected. The staff role is
 *   resolved per page in `lib/admin/auth.ts`, never here: Proxy runs on every
 *   navigation and must stay cheap.
 */
export async function updateAdminSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return redirectToLoginIfNeeded(request, false, response);
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
        // Cache headers from @supabase/ssr: an auth response must never be
        // cached by a CDN and served to another user.
        Object.entries(headers).forEach(([key, value]) => {
          response.headers.set(key, value);
        });
      },
    },
  });

  // Keep this immediately after createServerClient: no other code between the
  // two, or a refresh can race the response and sign the user out at random.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return redirectToLoginIfNeeded(request, signedIn, response);
}

function redirectToLoginIfNeeded(
  request: NextRequest,
  signedIn: boolean,
  response: NextResponse,
): NextResponse {
  const target = adminRedirectTarget(request.nextUrl.pathname, signedIn);

  if (target === null) {
    return response;
  }

  const redirectResponse = NextResponse.redirect(new URL(target, request.url));

  // A redirect must carry any refreshed auth cookies and their cache headers,
  // otherwise the next request still has the expired token.
  response.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie));
  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = response.headers.get(header);

    if (value !== null) {
      redirectResponse.headers.set(header, value);
    }
  }

  return redirectResponse;
}
