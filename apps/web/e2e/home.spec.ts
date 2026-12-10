import { expect, test } from "@playwright/test";

test("home page loads with a single h1", async ({ page }) => {
  await page.goto("/");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("HoneyGlow");
});

test("home page is accessible: lang, skip link and main landmark", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  await expect(skipLink).toHaveAttribute("href", "#main-content");
  await expect(page.locator("main#main-content")).toBeVisible();

  // The skip link is the first tab stop and becomes visible when focused.
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
});
