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

import { signInAction } from "./actions";
import { initialSignInState } from "./sign-in-state";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

function client(signInResult: unknown) {
  return { auth: { signInWithPassword: vi.fn().mockResolvedValue(signInResult) } };
}

beforeEach(() => {
  vi.clearAllMocks();
  navigation.redirect.mockImplementation((url: string): never => {
    throw new RedirectError(url);
  });
});

describe("signInAction", () => {
  it("rejects an invalid email or empty password before calling Supabase", async () => {
    const email = await signInAction(
      initialSignInState,
      form({ email: "not-an-email", password: "secret" }),
    );
    const password = await signInAction(
      initialSignInState,
      form({ email: "demo.owner@example.test", password: "" }),
    );

    expect(email).toEqual({ error: "validation", fieldErrors: { email: true } });
    expect(password).toEqual({ error: "validation", fieldErrors: { password: true } });
    expect(authServer.createSupabaseAuthServerClient).not.toHaveBeenCalled();
  });

  it("reports unavailable when Supabase is not configured", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(
      signInAction(initialSignInState, form({ email: "demo.owner@example.test", password: "x" })),
    ).resolves.toEqual({ error: "unavailable" });
  });

  it("returns a generic invalid error for wrong credentials", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(
      client({ data: null, error: { message: "Invalid login credentials" } }),
    );

    await expect(
      signInAction(
        initialSignInState,
        form({ email: "demo.owner@example.test", password: "wrong" }),
      ),
    ).resolves.toEqual({ error: "invalid" });
  });

  it("normalises the email and redirects to the intended admin page", async () => {
    const supabase = client({ data: { user: { id: "user-1" } }, error: null });
    authServer.createSupabaseAuthServerClient.mockResolvedValue(supabase);

    await expect(
      signInAction(
        initialSignInState,
        form({
          email: "  Demo.Owner@Example.Test ",
          password: "demo-password-123",
          next: "/admin/money",
        }),
      ),
    ).rejects.toThrow("redirect:/admin/money");
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "demo.owner@example.test",
      password: "demo-password-123",
    });
  });

  it("never follows an external next value", async () => {
    authServer.createSupabaseAuthServerClient.mockResolvedValue(client({ error: null }));

    await expect(
      signInAction(
        initialSignInState,
        form({ email: "demo.owner@example.test", password: "x", next: "https://evil.example" }),
      ),
    ).rejects.toThrow("redirect:/admin");
  });
});
