import { expect, test } from "@playwright/test";

test("gallery page loads with a single h1", async ({ page }) => {
  await page.goto("/gallery");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("Gallery");
});

test("gallery page states the consent rule and the honest empty state", async ({ page }) => {
  await page.goto("/gallery");
  await expect(page.getByText("Loading gallery")).toBeHidden();

  await expect(page.getByText("Photos are published only with customer consent.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "No photos published yet" })).toBeVisible();
  // No tags exist, so the filter chips are not rendered.
  await expect(page.getByRole("navigation", { name: "Filter photos by service" })).toHaveCount(0);
});

test("the header Gallery link reaches the gallery page", async ({ page }) => {
  await page.goto("/");

  const galleryLink = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Gallery" });

  await expect(galleryLink).toHaveAttribute("href", "/gallery");
  await galleryLink.click();
  await expect(page).toHaveURL(/\/gallery$/);
  await expect(page.getByRole("heading", { level: 1, name: "Gallery" })).toBeVisible();
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("keeps the fixed quick actions on the gallery page", async ({ page }) => {
    await page.goto("/gallery");

    const bar = page.getByRole("navigation", { name: "Quick actions" });

    await expect(bar).toBeVisible();
    await expect(bar.getByRole("link", { name: "Book" })).toHaveAttribute("href", "/book");
    await expect(bar.getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  test("does not scroll horizontally", async ({ page }) => {
    await page.goto("/gallery");
    await expect(page.getByText("Loading gallery")).toBeHidden();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });

    expect(overflow).toBeLessThanOrEqual(1);
  });
});
