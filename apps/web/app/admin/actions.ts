"use server";

import { redirect } from "next/navigation";

import { ADMIN_LOGIN_PATH } from "@/lib/admin/routing";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

/** Ends the staff session and returns to the sign-in page. */
export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseAuthServerClient();

  if (supabase !== null) {
    await supabase.auth.signOut();
  }

  redirect(ADMIN_LOGIN_PATH);
}
