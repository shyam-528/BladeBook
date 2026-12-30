// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  staff: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  limit: vi.fn(),
  customer: vi.fn(),
  register: vi.fn(),
  profile: vi.fn(),
}));
vi.mock("@/lib/supabase/auth-server", () => ({
  createSupabaseAuthServerClient: async () => ({
    auth: { signInWithPassword: mocks.login, signOut: mocks.logout },
  }),
}));
vi.mock("@/lib/data/staff-auth", () => ({ findStaffIdentityByAuthUserId: mocks.staff }));
vi.mock("@/lib/server/rate-limit", () => ({
  clientIp: () => null,
  checkAdminLoginLimit: mocks.limit,
  checkSessionAttemptLimit: mocks.limit,
}));
vi.mock("@/lib/supabase/server", () => ({
  createLoginClient: () => ({ auth: { signInWithPassword: mocks.customer } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdminClient: () => ({ auth: { admin: { createUser: mocks.register } } }),
}));
vi.mock("@/lib/server/customer-account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/customer-account")>()),
  accountFromToken: mocks.profile,
}));

import { POST } from "./route";

function submit(username: string, extra: Record<string, string> = {}, cookie = "") {
  return POST(
    new Request("http://localhost/api/v1/account", {
      method: "POST",
      headers: { "content-type": "application/json", "x-honeyglow-account": "1", cookie },
      body: JSON.stringify({ action: "login", username, password: randomUUID(), ...extra }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.limit.mockResolvedValue({ status: "ok" });
  mocks.login.mockResolvedValue({ data: { user: { id: "staff-id" } }, error: null });
  mocks.logout.mockResolvedValue({ error: null });
  mocks.staff.mockResolvedValue({ status: "ok", data: { role: "owner" } });
  mocks.customer.mockResolvedValue({
    data: { session: { access_token: randomUUID(), expires_in: 3600 } },
    error: null,
  });
  mocks.profile.mockResolvedValue({
    id: "customer-id",
    username: "member_one",
    fullName: "Test member",
    mobile: "+919876543210",
  });
  mocks.register.mockResolvedValue({ error: null });
});

it("opens the dashboard only after verifying the active staff identity", async () => {
  const result = await submit("Owner@example.test");
  expect(mocks.limit).toHaveBeenCalledWith(null, "owner@example.test");
  expect(mocks.staff).toHaveBeenCalledWith(expect.anything(), "staff-id");
  expect(await result.json()).toEqual({ data: { destination: "/admin" } });
  expect(result.headers.get("set-cookie")?.includes("Max-Age=0")).toBe(true);
});

it("rejects a valid Auth user without a staff record even if the request says owner", async () => {
  mocks.staff.mockResolvedValueOnce({ status: "ok", data: null });
  const result = await submit("other@example.test", { role: "owner" });
  expect(result.status).toBe(401);
  expect(mocks.logout).toHaveBeenCalledWith({ scope: "local" });
});

it("checks the throttle before attempting a staff sign-in", async () => {
  mocks.limit.mockResolvedValueOnce({
    status: "error",
    error: { status: 429, code: "RATE_LIMITED", message: "Try later" },
  });
  expect((await submit("owner@example.test")).status).toBe(429);
  expect(mocks.login).not.toHaveBeenCalled();
});

it("rejects staff emails at customer registration", async () => {
  expect(
    (
      await submit("owner@example.test", {
        action: "register",
        fullName: "Sample",
        mobile: "9876543210",
      })
    ).status,
  ).toBe(400);
  expect(mocks.register).not.toHaveBeenCalled();
  expect(mocks.login).not.toHaveBeenCalled();
});

it.each(["register", "login"])(
  "keeps a customer %s on the storefront and clears prior staff access",
  async (action) => {
    const result = await submit(
      "member_one",
      { action, fullName: "Sample", mobile: "9876543210", role: "owner", destination: "/admin" },
      "sb-local-auth-token.0=test",
    );
    expect(result.status).toBe(200);
    const { data } = await result.json();
    expect(data.username).toBe("member_one");
    expect(data).not.toHaveProperty("destination");
    expect(mocks.login).not.toHaveBeenCalled();
    expect(mocks.logout).toHaveBeenCalledWith({ scope: "local" });
  },
);
