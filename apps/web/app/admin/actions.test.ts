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

vi.mock("next/navigation", () => navigation);
vi.mock("@/lib/supabase/auth-server", () => authServer);

import { signOutAction } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  navigation.redirect.mockImplementation((url: string): never => {
    throw new RedirectError(url);
  });
});

describe("signOutAction", () => {
  it("ends the Supabase session and returns to login", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    authServer.createSupabaseAuthServerClient.mockResolvedValue({ auth: { signOut } });

    await expect(signOutAction()).rejects.toThrow("redirect:/admin/login");
    expect(signOut).toHaveBeenCalled();
  });

  it("still redirects when Supabase is not configured", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(signOutAction()).rejects.toThrow("redirect:/admin/login");
  });
});
