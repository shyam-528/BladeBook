import { z } from "zod";
import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";
import { findStaffIdentityByAuthUserId } from "@/lib/data/staff-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createLoginClient } from "@/lib/supabase/server";
import {
  accountFromToken,
  credentials,
  CUSTOMER_COOKIE,
  customerCookie,
  type VerifiedCustomer,
} from "@/lib/server/customer-account";
import { checkAdminLoginLimit, checkSessionAttemptLimit, clientIp } from "@/lib/server/rate-limit";
import { jsonError } from "@/lib/server/http";

function profile(account: VerifiedCustomer | null) {
  const data = account && {
    username: account.username,
    fullName: account.fullName,
    mobile: account.mobile,
  };
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
}

function unavailable() {
  return jsonError(503, "ACCOUNT_UNAVAILABLE", "Account service is unavailable.");
}

export async function GET(request: Request) {
  try {
    const token = customerCookie(request);
    return profile(token ? await accountFromToken(token) : null);
  } catch {
    return unavailable();
  }
}

function cookieOptions(request: Request, maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: new URL(request.url).protocol === "https:" || process.env.NODE_ENV === "production",
    path: "/api/v1",
    maxAge,
  };
}

export async function POST(request: Request) {
  // Require an explicit same-origin fetch, including on sign-out.
  if (
    request.headers.get("x-honeyglow-account") !== "1" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return jsonError(403, "FORBIDDEN", "Invalid request.");
  const body: unknown = await request.json().catch(() => null);
  if (body && typeof body === "object" && "action" in body && body.action === "logout") {
    const response = profile(null);
    response.cookies.set(CUSTOMER_COOKIE, "", cookieOptions(request, 0));
    return response;
  }
  const staff = staffCredentials.safeParse(body);
  if (staff.success) {
    try {
      return await staffLogin(request, staff.data);
    } catch {
      return unavailable();
    }
  }
  const parsed = credentials.safeParse(body);
  if (!parsed.success) return jsonError(400, "VALIDATION_ERROR", "Check your account details.");
  const limit = await checkSessionAttemptLimit(clientIp(request) ?? "127.0.0.1");
  if (limit.status === "error")
    return jsonError(limit.error.status, limit.error.code, limit.error.message);
  try {
    const admin = getSupabaseAdminClient();
    const client = createLoginClient();
    if (!client || !admin) return unavailable();
    const input = parsed.data;
    // Supabase's password provider requires an email-shaped identifier.
    // This reserved domain is never used to send mail or verify a contact.
    const email = input.username + "@customers.honeyglow.invalid";
    if (input.action === "register") {
      const { error } = await admin.auth.admin.createUser({
        email,
        password: input.password,
        email_confirm: true,
        app_metadata: { hg_login: input.username },
        user_metadata: { full_name: input.fullName, mobile: input.mobile },
      });
      if (error) {
        if (error.code === "email_exists" || error.code === "user_already_exists")
          return jsonError(409, "USERNAME_TAKEN", "Choose a different user ID.");
        return unavailable();
      }
    }
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password: input.password,
    });
    if (error || !data.session)
      return jsonError(401, "INVALID_LOGIN", "Check your user ID and password.");
    const account = await accountFromToken(data.session.access_token);
    if (!account || account.username !== input.username) return unavailable();
    // A shared browser must not retain the previous staff member’s dashboard access.
    if (/(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(request.headers.get("cookie") ?? "")) {
      const previous = await createSupabaseAuthServerClient();
      if (!previous || (await previous.auth.signOut({ scope: "local" })).error)
        return unavailable();
    }
    const response = profile(account);
    response.cookies.set(
      CUSTOMER_COOKIE,
      data.session.access_token,
      cookieOptions(request, Math.min(3600, data.session.expires_in)),
    );
    return response;
  } catch {
    return unavailable();
  }
}

// An email selects the staff authentication provider. Only the active staff
// record associated with the verified Auth user can open the dashboard.
const staffCredentials = z.object({
  action: z.literal("login"),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email())
    .refine((value) => !value.endsWith("@customers.honeyglow.invalid")),
  password: z.string().min(1).max(256),
});

async function staffLogin(request: Request, input: z.infer<typeof staffCredentials>) {
  const limit = await checkAdminLoginLimit(clientIp(request), input.username);
  if (limit.status === "error")
    return jsonError(limit.error.status, limit.error.code, limit.error.message);
  const client = await createSupabaseAuthServerClient();
  if (!client) return unavailable();
  const rejected = () => jsonError(401, "INVALID_LOGIN", "Check your login details.");
  const { data, error } = await client.auth.signInWithPassword({
    email: input.username,
    password: input.password,
  });
  if (error || !data.user) return rejected();
  const staff = await findStaffIdentityByAuthUserId(client, data.user.id);
  if (staff.status === "error" || !staff.data) {
    await client.auth.signOut({ scope: "local" });
    return staff.status === "error" ? unavailable() : rejected();
  }
  const response = NextResponse.json(
    { data: { destination: "/admin" } },
    { headers: { "Cache-Control": "private, no-store" } },
  );
  response.cookies.set(CUSTOMER_COOKIE, "", cookieOptions(request, 0));
  return response;
}
