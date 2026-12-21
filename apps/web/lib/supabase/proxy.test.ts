import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ssr = vi.hoisted(() => ({ createServerClient: vi.fn() }));

vi.mock("@supabase/ssr", () => ssr);

import { updateAdminSession } from "./proxy";

const ENV_KEYS = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"] as const;
const saved: Record<string, string | undefined> = {};

function clientWithClaims(claims: unknown) {
  return {
    auth: { getClaims: vi.fn().mockResolvedValue({ data: { claims }, error: null }) },
  };
}

function request(path: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    process.env[key] = "http://127.0.0.1:54321";
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
});

describe("admin session proxy", () => {
  it("redirects a signed-out request to login, keeping the intended page", async () => {
    ssr.createServerClient.mockReturnValue(clientWithClaims(null));

    const response = await updateAdminSession(request("/admin/manage"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/admin/login?next=%2Fadmin%2Fmanage",
    );
  });

  it("redirects the dashboard index without a next parameter", async () => {
    ssr.createServerClient.mockReturnValue(clientWithClaims(null));

    const response = await updateAdminSession(request("/admin"));

    expect(response.headers.get("location")).toBe("http://localhost:3000/admin/login");
  });

  it("lets a signed-in request through", async () => {
    ssr.createServerClient.mockReturnValue(clientWithClaims({ sub: "user-1" }));

    const response = await updateAdminSession(request("/admin/money"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("keeps the login page public", async () => {
    ssr.createServerClient.mockReturnValue(clientWithClaims(null));

    const response = await updateAdminSession(request("/admin/login"));

    expect(response.status).toBe(200);
  });

  it("redirects when Supabase is not configured", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    const response = await updateAdminSession(request("/admin/today"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/admin/login");
    expect(ssr.createServerClient).not.toHaveBeenCalled();
  });
});
