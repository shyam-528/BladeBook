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

const nextHeaders = vi.hoisted(() => ({ headers: vi.fn() }));

const rateLimit = vi.hoisted(() => ({
  clientIp: vi.fn(),
  checkAdminLoginLimit: vi.fn(),
}));

vi.mock("next/navigation", () => navigation);
vi.mock("next/headers", () => nextHeaders);
vi.mock("@/lib/supabase/auth-server", () => authServer);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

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

function rateLimitedError() {
  return {
    status: "error",
    error: { code: "RATE_LIMITED", message: "Too many sign-in attempts.", status: 429 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  navigation.redirect.mockImplementation((url: string): never => {
    throw new RedirectError(url);
  });
  nextHeaders.headers.mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.5" }));
  rateLimit.clientIp.mockReturnValue("203.0.113.5");
  rateLimit.checkAdminLoginLimit.mockResolvedValue({ status: "ok", data: true });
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
    expect(rateLimit.checkAdminLoginLimit).not.toHaveBeenCalled();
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
    expect(rateLimit.clientIp).toHaveBeenCalledWith({ headers: expect.any(Headers) });
    expect(rateLimit.checkAdminLoginLimit).toHaveBeenCalledTimes(1);
    expect(rateLimit.checkAdminLoginLimit).toHaveBeenCalledWith(
      "203.0.113.5",
      "demo.owner@example.test",
    );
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

  it("stops before the auth provider when the attempt limit is reached", async () => {
    rateLimit.checkAdminLoginLimit.mockResolvedValue(rateLimitedError());

    await expect(
      signInAction(
        initialSignInState,
        form({ email: "demo.owner@example.test", password: "guess" }),
      ),
    ).resolves.toEqual({ error: "rate_limited" });

    expect(authServer.createSupabaseAuthServerClient).not.toHaveBeenCalled();
  });

  it("reports unavailable when the attempt limit cannot be checked", async () => {
    rateLimit.checkAdminLoginLimit.mockResolvedValue({
      status: "error",
      error: { code: "INTERNAL_ERROR", message: "Sign-in is unavailable.", status: 503 },
    });

    await expect(
      signInAction(
        initialSignInState,
        form({ email: "demo.owner@example.test", password: "guess" }),
      ),
    ).resolves.toEqual({ error: "unavailable" });

    expect(authServer.createSupabaseAuthServerClient).not.toHaveBeenCalled();
  });
});
