import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`redirect:${url}`);
    this.name = "RedirectError";
  }
}

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw new RedirectError(url);
  }),
}));

const authServer = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));
const staffAuth = vi.hoisted(() => ({ findStaffIdentityByAuthUserId: vi.fn() }));

vi.mock("next/navigation", () => navigation);
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/lib/supabase/auth-server", () => authServer);
vi.mock("@/lib/data/staff-auth", () => staffAuth);

import { getAdminAuthState, requireAdminArea } from "./auth";
import { ADMIN_AREAS, areaPath } from "./roles";

const USER_ID = "d0000000-0000-4000-8000-000000000101";

function fakeClient(claimsResult: unknown) {
  return {
    auth: { getClaims: vi.fn().mockResolvedValue(claimsResult) },
  };
}

function claims(sub: string, email?: string) {
  return { data: { claims: { sub, ...(email ? { email } : {}) } }, error: null };
}

beforeEach(() => {
  vi.clearAllMocks();
  navigation.redirect.mockImplementation((url: string): never => {
    throw new RedirectError(url);
  });
});

describe("getAdminAuthState", () => {
  it("is unavailable without a configured Supabase client", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(getAdminAuthState()).resolves.toEqual({ status: "unavailable" });
  });

  it("treats a failed or missing token as signed out", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      fakeClient({ data: { claims: null }, error: { message: "bad jwt" } }),
    );

    await expect(getAdminAuthState()).resolves.toEqual({ status: "signed-out" });
  });

  it("treats an empty subject as signed out", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(fakeClient(claims("")));

    await expect(getAdminAuthState()).resolves.toEqual({ status: "signed-out" });
  });

  it("reports an authenticated user with no staff row as not staff", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      fakeClient(claims(USER_ID, "someone@example.test")),
    );
    staffAuth.findStaffIdentityByAuthUserId.mockResolvedValue({ status: "ok", data: null });

    await expect(getAdminAuthState()).resolves.toEqual({
      status: "not-staff",
      email: "someone@example.test",
    });
  });

  it("denies when the staff lookup fails instead of defaulting a role", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(fakeClient(claims(USER_ID)));
    staffAuth.findStaffIdentityByAuthUserId.mockResolvedValue({ status: "error" });

    await expect(getAdminAuthState()).resolves.toEqual({ status: "unavailable" });
  });

  it("returns the role resolved from the database", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      fakeClient(claims(USER_ID, "demo.receptionist@example.test")),
    );
    staffAuth.findStaffIdentityByAuthUserId.mockResolvedValue({
      status: "ok",
      data: { staffId: "staff-1", displayName: "Demo Receptionist", role: "receptionist" },
    });

    await expect(getAdminAuthState()).resolves.toEqual({
      status: "staff",
      staff: {
        staffId: "staff-1",
        displayName: "Demo Receptionist",
        role: "receptionist",
        email: "demo.receptionist@example.test",
      },
    });
    expect(staffAuth.findStaffIdentityByAuthUserId).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
    );
  });
});

describe("requireAdminArea", () => {
  function signInAs(role: "owner" | "receptionist" | "barber") {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(fakeClient(claims(USER_ID)));
    staffAuth.findStaffIdentityByAuthUserId.mockResolvedValue({
      status: "ok",
      data: { staffId: "staff-1", displayName: "Demo", role },
    });
  }

  it("redirects a signed-out request to login with the intended page", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      fakeClient({ data: { claims: null }, error: null }),
    );

    await expect(requireAdminArea("money")).rejects.toThrow(
      "redirect:/admin/login?next=%2Fadmin%2Fmoney",
    );
  });

  it("redirects a signed-out request from every area to login", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      fakeClient({ data: { claims: null }, error: null }),
    );

    for (const area of ADMIN_AREAS) {
      const intended = areaPath(area);

      await expect(requireAdminArea(area), area).rejects.toThrow(
        intended === "/admin"
          ? "redirect:/admin/login"
          : `redirect:/admin/login?next=${encodeURIComponent(intended)}`,
      );
    }
  });

  it("redirects a non-staff user to the denied page", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(fakeClient(claims(USER_ID)));
    staffAuth.findStaffIdentityByAuthUserId.mockResolvedValue({ status: "ok", data: null });

    await expect(requireAdminArea("today")).rejects.toThrow("redirect:/admin/denied");
  });

  it("lets the owner into every area", async () => {
    signInAs("owner");

    for (const area of ["today", "manage", "audit"] as const) {
      await expect(requireAdminArea(area)).resolves.toMatchObject({ role: "owner" });
    }
  });

  it("lets the receptionist into today, customers and money but not manage", async () => {
    signInAs("receptionist");

    await expect(requireAdminArea("today")).resolves.toMatchObject({ role: "receptionist" });
    await expect(requireAdminArea("customers")).resolves.toMatchObject({ role: "receptionist" });
    await expect(requireAdminArea("money")).resolves.toMatchObject({ role: "receptionist" });
    await expect(requireAdminArea("manage")).rejects.toThrow("redirect:/admin/denied");
  });

  it("lets the barber into today only", async () => {
    signInAs("barber");

    await expect(requireAdminArea("today")).resolves.toMatchObject({ role: "barber" });
    await expect(requireAdminArea("customers")).rejects.toThrow("redirect:/admin/denied");
    await expect(requireAdminArea("money")).rejects.toThrow("redirect:/admin/denied");
  });
});
