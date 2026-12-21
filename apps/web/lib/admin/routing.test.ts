import { describe, expect, it } from "vitest";

import {
  ADMIN_DENIED_PATH,
  ADMIN_LOGIN_PATH,
  adminLoginPath,
  adminRedirectTarget,
  safeAdminNext,
} from "./routing";

describe("safeAdminNext", () => {
  it("keeps same-app admin paths", () => {
    expect(safeAdminNext("/admin")).toBe("/admin");
    expect(safeAdminNext("/admin/money")).toBe("/admin/money");
    expect(safeAdminNext("/admin/today?filter=barber-a")).toBe("/admin/today?filter=barber-a");
  });

  it("falls back to the dashboard for external or malformed values", () => {
    expect(safeAdminNext(undefined)).toBe("/admin");
    expect(safeAdminNext(null)).toBe("/admin");
    expect(safeAdminNext("")).toBe("/admin");
    expect(safeAdminNext("https://evil.example")).toBe("/admin");
    expect(safeAdminNext("//evil.example/admin")).toBe("/admin");
    expect(safeAdminNext("/administer")).toBe("/admin");
    expect(safeAdminNext("/admin\\evil")).toBe("/admin");
    expect(safeAdminNext("/admin\r\nLocation: https://evil.example")).toBe("/admin");
    expect(safeAdminNext("/services")).toBe("/admin");
  });

  it("never returns to the login or denied page after signing in", () => {
    expect(safeAdminNext(ADMIN_LOGIN_PATH)).toBe("/admin");
    expect(safeAdminNext(`${ADMIN_LOGIN_PATH}?next=/admin/money`)).toBe("/admin");
    expect(safeAdminNext(ADMIN_DENIED_PATH)).toBe("/admin");
  });
});

describe("adminLoginPath", () => {
  it("omits the next parameter for the dashboard itself", () => {
    expect(adminLoginPath()).toBe(ADMIN_LOGIN_PATH);
    expect(adminLoginPath("/admin")).toBe(ADMIN_LOGIN_PATH);
  });

  it("keeps a safe intended page and drops an unsafe one", () => {
    expect(adminLoginPath("/admin/money")).toBe(`${ADMIN_LOGIN_PATH}?next=%2Fadmin%2Fmoney`);
    expect(adminLoginPath("https://evil.example")).toBe(ADMIN_LOGIN_PATH);
  });
});

describe("adminRedirectTarget", () => {
  it("ignores paths outside /admin", () => {
    expect(adminRedirectTarget("/", false)).toBeNull();
    expect(adminRedirectTarget("/services", false)).toBeNull();
  });

  it("leaves the login page public", () => {
    expect(adminRedirectTarget(ADMIN_LOGIN_PATH, false)).toBeNull();
    expect(adminRedirectTarget(ADMIN_LOGIN_PATH, true)).toBeNull();
  });

  it("sends signed-out visitors to login with the intended page", () => {
    expect(adminRedirectTarget("/admin", false)).toBe(ADMIN_LOGIN_PATH);
    expect(adminRedirectTarget("/admin/money", false)).toBe(
      `${ADMIN_LOGIN_PATH}?next=%2Fadmin%2Fmoney`,
    );
    // The denied page is not a useful post-login destination.
    expect(adminRedirectTarget("/admin/denied", false)).toBe(ADMIN_LOGIN_PATH);
  });

  it("lets a signed-in user through to every admin page", () => {
    expect(adminRedirectTarget("/admin", true)).toBeNull();
    expect(adminRedirectTarget("/admin/money", true)).toBeNull();
    expect(adminRedirectTarget("/admin/denied", true)).toBeNull();
  });
});
