import { expect, test } from "@playwright/test";

test("contact page loads with a single h1", async ({ page }) => {
  await page.goto("/contact");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("Contact & policies");
});

test("contact page offers call, WhatsApp and directions", async ({ page }) => {
  await page.goto("/contact");

  const main = page.getByRole("main");

  await expect(main.getByRole("link", { name: "Call", exact: true })).toHaveAttribute(
    "href",
    "tel:+919538329732",
  );
  await expect(main.getByRole("link", { name: "WhatsApp", exact: true })).toHaveAttribute(
    "href",
    "https://wa.me/919538329732",
  );
  await expect(main.getByRole("link", { name: "Directions", exact: true })).toHaveAttribute(
    "href",
    /^https:\/\/www\.google\.com\/maps\/search\//,
  );
});

test("contact page shows the address and opening hours", async ({ page }) => {
  await page.goto("/contact");

  const main = page.getByRole("main");

  await expect(main.getByText("CNR School opposite, Walajapet, Ranipet")).toBeVisible();
  await expect(main.getByText("7:00 AM to 8:00 PM")).toBeVisible();
  await expect(main.getByText("Tuesday")).toBeVisible();
  await expect(main.getByText("Closed", { exact: true })).toBeVisible();
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("does not scroll horizontally", async ({ page }) => {
    await page.goto("/contact");

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });

    expect(overflow).toBeLessThanOrEqual(1);
  });
});
