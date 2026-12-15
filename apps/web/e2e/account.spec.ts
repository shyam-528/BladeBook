import { expect, test } from "@playwright/test";

/** Customer account and walk-in queue screens (Phase 3 T9b). */

test("my bookings shows the mobile sign-in form", async ({ page }) => {
  await page.goto("/my-bookings");

  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

  const form = page.getByRole("region", { name: "Sign in" });

  await expect(form).toBeVisible();
  await expect(form.getByLabel("Mobile number")).toBeVisible();
  await expect(form.getByRole("button", { name: "Send code" })).toBeDisabled();
});

test("queue page shows the shop status and the join form", async ({ page }) => {
  await page.goto("/queue");

  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: "Join the queue" })).toBeVisible();
  await expect(page.getByLabel("Service")).toBeVisible();
  await expect(page.getByLabel("Mobile number")).toBeVisible();
  await expect(page.getByRole("button", { name: "Join queue" })).toBeVisible();
});

test("queue display renders its ticket board states", async ({ page }) => {
  await page.goto("/queue/display");

  await expect(page.getByRole("heading", { level: 1, name: "Shop display" })).toBeVisible();

  const board = page.locator('[data-surface="dark"]');

  await expect(board).toBeVisible();
  // Either the live board or a reconnecting state - never a fabricated ticket.
  await expect(board).toContainText(/Now serving|Display reconnecting/);
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  for (const route of ["/book", "/my-bookings", "/queue"]) {
    test(`${route} does not scroll horizontally`, async ({ page }) => {
      await page.goto(route);

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });

      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});
