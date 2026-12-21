import type { SupabaseClient } from "@supabase/supabase-js";

import { isStaffRole, type StaffRole } from "@/lib/admin/roles";
import type { DataResult } from "@/lib/data/catalogue";

/**
 * Server-side staff identity lookup for the admin dashboard.
 *
 * The role always comes from the database (staff.auth_user_id -> roles.code),
 * never from a cookie, header or form value (docs/SPEC.md §2 rule 2, §10). The
 * query runs as the signed-in user through row-level security: the
 * `staff_select_self` and `roles_staff_select` policies let a staff member read
 * exactly their own row and role.
 *
 * A failed read is an error, never "no staff": the guard must not turn a
 * database outage into a role decision.
 */

export interface StaffIdentity {
  staffId: string;
  displayName: string;
  role: StaffRole;
}

type StaffRow = {
  id: string;
  display_name: string;
  roles: { code: string } | { code: string }[] | null;
};

function roleCodeOf(roles: StaffRow["roles"]): string | null {
  // PostgREST returns an object for a many-to-one embed; an array is
  // tolerated so a changed relationship shape does not silently deny access.
  if (Array.isArray(roles)) {
    return roles[0]?.code ?? null;
  }

  return roles?.code ?? null;
}

export async function findStaffIdentityByAuthUserId(
  client: SupabaseClient,
  authUserId: string,
): Promise<DataResult<StaffIdentity | null>> {
  try {
    const { data, error } = await client
      .from("staff")
      .select("id, display_name, roles ( code )")
      .eq("auth_user_id", authUserId)
      .eq("is_active", true)
      .maybeSingle();

    if (error) {
      return { status: "error" };
    }

    if (data === null) {
      return { status: "ok", data: null };
    }

    const row = data as StaffRow;
    const roleCode = roleCodeOf(row.roles);

    // An unknown role is a configuration error: deny access, do not guess.
    if (!isStaffRole(roleCode)) {
      return { status: "error" };
    }

    return {
      status: "ok",
      data: { staffId: row.id, displayName: row.display_name, role: roleCode },
    };
  } catch {
    return { status: "error" };
  }
}
