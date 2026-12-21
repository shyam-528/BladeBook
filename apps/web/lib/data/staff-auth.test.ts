import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { findStaffIdentityByAuthUserId } from "./staff-auth";

const USER_ID = "d0000000-0000-4000-8000-000000000101";

function fakeClient(outcome: { data?: unknown; error?: unknown; throws?: boolean }) {
  const maybeSingle = vi.fn(async () => {
    if (outcome.throws) {
      throw new Error("network down");
    }

    return { data: outcome.data ?? null, error: outcome.error ?? null };
  });
  const activeEq = vi.fn(() => ({ maybeSingle }));
  const userEq = vi.fn(() => ({ eq: activeEq }));
  const select = vi.fn(() => ({ eq: userEq }));
  const from = vi.fn(() => ({ select }));

  return {
    client: { from } as unknown as SupabaseClient,
    from,
    select,
    userEq,
    activeEq,
  };
}

describe("findStaffIdentityByAuthUserId", () => {
  it("maps a staff row with an embedded role object", async () => {
    const fake = fakeClient({
      data: { id: "staff-1", display_name: "Demo Owner", roles: { code: "owner" } },
    });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "ok",
      data: { staffId: "staff-1", displayName: "Demo Owner", role: "owner" },
    });
    expect(fake.from).toHaveBeenCalledWith("staff");
    expect(fake.select).toHaveBeenCalledWith("id, display_name, roles ( code )");
    expect(fake.userEq).toHaveBeenCalledWith("auth_user_id", USER_ID);
    expect(fake.activeEq).toHaveBeenCalledWith("is_active", true);
  });

  it("tolerates an embedded role returned as an array", async () => {
    const fake = fakeClient({
      data: { id: "staff-3", display_name: "Demo Barber A", roles: [{ code: "barber" }] },
    });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toMatchObject({
      status: "ok",
      data: { role: "barber" },
    });
  });

  it("returns null when no active staff row matches", async () => {
    const fake = fakeClient({ data: null });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "ok",
      data: null,
    });
  });

  it("treats a query error as an error, never as no staff", async () => {
    const fake = fakeClient({ error: { message: "rls" } });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "error",
    });
  });

  it("rejects an unknown role code", async () => {
    const fake = fakeClient({
      data: { id: "staff-1", display_name: "Demo", roles: { code: "manager" } },
    });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "error",
    });
  });

  it("rejects a missing role", async () => {
    const fake = fakeClient({ data: { id: "staff-1", display_name: "Demo", roles: null } });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "error",
    });
  });

  it("never throws on a network failure", async () => {
    const fake = fakeClient({ throws: true });

    await expect(findStaffIdentityByAuthUserId(fake.client, USER_ID)).resolves.toEqual({
      status: "error",
    });
  });
});
