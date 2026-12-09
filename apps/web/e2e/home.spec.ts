import { expect, test } from "@playwright/test";

test("home page loads with a single h1", async ({ page }) => {
  await page.goto("/");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("HoneyGlow");
});
