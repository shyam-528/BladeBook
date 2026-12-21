"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { safeAdminNext } from "@/lib/admin/routing";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";

import type { SignInState } from "./sign-in-state";

/**
 * Staff sign-in with Supabase Auth (email + password).
 *
 * The role is not part of the form and not part of the session decision here:
 * after sign-in the dashboard guard resolves the staff row and role from the
 * database. Errors are deliberately generic ("email or password is not
 * correct") so the form does not reveal which staff emails exist.
 */

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1),
});

export async function signInAction(
  _previousState: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));

    return {
      error: "validation",
      fieldErrors: {
        email: fields.has("email") ? true : undefined,
        password: fields.has("password") ? true : undefined,
      },
    };
  }

  const supabase = await createSupabaseAuthServerClient();

  if (supabase === null) {
    return { error: "unavailable" };
  }

  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    return { error: "invalid" };
  }

  redirect(safeAdminNext(formData.get("next")));
}
