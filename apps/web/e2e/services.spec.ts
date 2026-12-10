import { expect, test } from "@playwright/test";

test("services page loads with a single h1", async ({ page }) => {
  await page.goto("/services");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("Services");
});

test("services page resolves its catalogue region", async ({ page }) => {
  await page.goto("/services");

  await expect(page.getByText("Loading services")).toBeHidden();

  // With the seeded local database the list appears; without a Supabase
  // environment the honest empty state must appear instead of fake rows.
  const emptyState = page.getByRole("heading", { name: "No services are listed right now" });
  const bookLinks = page.getByRole("main").getByRole("link", { name: /^Book / });

  if ((await bookLinks.count()) === 0) {
    await expect(emptyState).toBeVisible();
  } else {
    await expect(emptyState).toBeHidden();
  }
});

test("every listed service has a book link carrying the service", async ({ page }) => {
  await page.goto("/services");
  await expect(page.getByText("Loading services")).toBeHidden();

  const bookLinks = page.getByRole("main").getByRole("link", { name: /^Book / });
  const count = await bookLinks.count();

  test.skip(count === 0, "No service rows without a configured catalogue");

  for (let index = 0; index < count; index += 1) {
    await expect(bookLinks.nth(index)).toHaveAttribute("href", /^\/book\?service=[a-z0-9-]+$/);
  }
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("does not scroll horizontally", async ({ page }) => {
    await page.goto("/services");
    await expect(page.getByText("Loading services")).toBeHidden();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });

    expect(overflow).toBeLessThanOrEqual(1);
  });
});
