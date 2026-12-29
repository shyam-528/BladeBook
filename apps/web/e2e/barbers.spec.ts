import { expect, test } from "@playwright/test";

test("old directory bookmarks land on Services with no public staff links", async ({ page }) => {
  await page.goto("/barbers");
  await expect(page).toHaveURL(/\/services$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Barbershop Services");
  await expect(page.locator('a[href="/barbers"]')).toHaveCount(0);
  await page.goto("/");
  await expect(page.locator("#chair-title")).toBeVisible();
  await expect(page.locator('a[href="/barbers"]')).toHaveCount(0);
});
