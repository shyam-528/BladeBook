import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import {
  decideAdminAccess,
  type AdminAuthState,
  type AdminStaffIdentity,
} from "@/lib/admin/access";
import { adminLoginPath } from "@/lib/admin/routing";
import { areaPath, type AdminArea } from "@/lib/admin/roles";
import { findStaffIdentityByAuthUserId } from "@/lib/data/staff-auth";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Server-side admin guard (docs/SPEC.md §2 rule 8, §10).
 *
 * Two layers:
 *   1. `proxy.ts` redirects requests without a verified session, and refreshes
 *      the auth cookies.
 *   2. This module re-checks the verified claims and resolves the staff role
 *      from the database. Every admin page calls `requireAdminArea`, because a
 *      layout is not re-rendered on client navigation and is never the
 *      security boundary.
 *
 * `cache` deduplicates the work within one render pass (layout + page); it is
 * not a cross-request cache, so a role change takes effect on the next request.
 */

export const getAdminAuthState = cache(async (): Promise<AdminAuthState> => {
  const supabase = await createSupabaseAuthServerClient();

  if (supabase === null) {
    return { status: "unavailable" };
  }

  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims ?? null;

  if (error || claims === null) {
    return { status: "signed-out" };
  }

  const userId = typeof claims.sub === "string" ? claims.sub : null;

  if (userId === null || userId === "") {
    return { status: "signed-out" };
  }

  const email = typeof claims.email === "string" ? claims.email : null;
  const staff = await findStaffIdentityByAuthUserId(supabase, userId);

  if (staff.status === "error") {
    // Database/auth failure: deny. Never fall back to a default role.
    return { status: "unavailable" };
  }

  if (staff.data === null) {
    return { status: "not-staff", email };
  }

  return {
    status: "staff",
    staff: {
      staffId: staff.data.staffId,
      displayName: staff.data.displayName,
      role: staff.data.role,
      email,
    },
  };
});

/**
 * Guards one admin area and returns the signed-in staff member.
 *
 * - No verified session, or auth unavailable: sign in again (the intended page
 *   is kept in `next`).
 * - Authenticated but not staff, or the role cannot open the area: the denied
 *   page, which explains the role.
 */
export async function requireAdminArea(area?: AdminArea): Promise<AdminStaffIdentity> {
  // Each page can be prerendered independently of the layout. Resolve the
  // session (including its expiry time) only in the incoming request.
  await connection();
  const state = await getAdminAuthState();
  const decision = decideAdminAccess(state, area);

  if (decision.action === "allow") {
    return decision.staff;
  }

  if (decision.reason === "signed-out" || decision.reason === "unavailable") {
    redirect(adminLoginPath(area === undefined ? "/admin" : areaPath(area)));
  }

  redirect(decision.to);
}

/** The denied page: needs an authenticated user, but no area. */
export type AdminSignedInState = Extract<
  AdminAuthState,
  { status: "not-staff" } | { status: "staff" }
>;

export async function requireAdminAuthState(): Promise<AdminSignedInState> {
  const state = await getAdminAuthState();

  if (state.status === "signed-out" || state.status === "unavailable") {
    redirect(adminLoginPath("/admin"));
  }

  return state;
}
