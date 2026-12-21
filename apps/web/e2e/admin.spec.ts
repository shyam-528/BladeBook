import { expect, test } from "@playwright/test";

test("a signed-out visitor is sent from the admin dashboard to staff sign-in", async ({ page }) => {
  await page.goto("/admin/money");

  await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fmoney$/);
  await expect(page.getByRole("heading", { level: 1, name: "Staff sign in" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});
