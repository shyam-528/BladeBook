import type { NextRequest } from "next/server";

import { updateAdminSession } from "@/lib/supabase/proxy";

/**
 * Next.js Proxy (the Next 16 name for Middleware) for the admin dashboard.
 *
 * Only /admin is matched: the public storefront and API routes do not pay for
 * a session check. The proxy refreshes the Supabase Auth cookies and redirects
 * signed-out visitors to the login page; authorization (staff role) happens in
 * each page through `requireAdminArea`.
 */
export async function proxy(request: NextRequest) {
  return updateAdminSession(request);
}

export const config = {
  matcher: ["/admin", "/admin/:path*"],
};
