import { z } from "zod";
import { ACCOUNT_HEADER, LOGIN_PATTERN, type CustomerAccount } from "@/lib/customer-account";
import { normalizeIndianMobile } from "@/lib/server/validation";

export const CUSTOMER_COOKIE = "hg_customer";
const login = z.object({
  username: z.string().trim().regex(new RegExp(LOGIN_PATTERN)).toLowerCase(),
  password: z
    .string()
    .min(10)
    .max(72)
    .refine((value) => Buffer.byteLength(value) <= 72),
});
export const credentials = z.discriminatedUnion("action", [
  login.extend({ action: z.literal("login") }),
  login.extend({
    action: z.literal("register"),
    fullName: z.string().trim().min(1).max(100),
    mobile: z.string().max(20).transform(normalizeIndianMobile).pipe(z.string()),
  }),
]);

// A dedicated header opts into account access. Never infer ownership from a phone.
export function customerCookie(request: Request) {
  return (
    request.headers
      .get("cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(CUSTOMER_COOKIE + "="))
      ?.slice(CUSTOMER_COOKIE.length + 1) ?? ""
  );
}

export function accountSession(request: Request) {
  const username = request.headers.get(ACCOUNT_HEADER);
  if (!username || !new RegExp(LOGIN_PATTERN).test(username)) return null;
  return "hg:" + username + ":" + customerCookie(request);
}

export type VerifiedCustomer = CustomerAccount & { id: string };
export async function accountFromToken(token: string): Promise<VerifiedCustomer | null> {
  const { getSupabaseAdminClient } = await import("@/lib/supabase/admin");
  const admin = getSupabaseAdminClient();
  if (!admin || !token) return null;
  const { data, error } = await admin.auth.getUser(token);
  const username: unknown = data.user?.app_metadata.hg_login;
  if (error || !data.user || typeof username !== "string") return null;
  const row = await admin
    .from("customers")
    .select("id, login_id, full_name, mobile")
    .eq("auth_user_id", data.user.id)
    .eq("login_id", username)
    .maybeSingle();
  if (row.error) throw new Error("Account lookup unavailable");
  if (!row.data) return null;
  return { id: row.data.id, username, fullName: row.data.full_name, mobile: row.data.mobile };
}
