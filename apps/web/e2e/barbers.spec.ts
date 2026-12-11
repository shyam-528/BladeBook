import { expect, test } from "@playwright/test";

/** Minimal shape of a PerformanceObserver "layout-shift" entry. */
type LayoutShiftEntry = PerformanceEntry & { value: number; hadRecentInput: boolean };

test("barbers page loads with a single h1", async ({ page }) => {
  await page.goto("/barbers");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("Barbers");
});

test("barbers page resolves its directory region", async ({ page }) => {
  await page.goto("/barbers");

  await expect(page.getByText("Loading barbers")).toBeHidden();

  // With the seeded local database the cards appear; without a Supabase
  // environment the honest empty state must appear instead of fake barbers.
  const emptyState = page.getByRole("heading", { name: "No barbers are listed yet" });
  const bookLinks = page.getByRole("main").getByRole("link", { name: /^Book with / });

  if ((await bookLinks.count()) === 0) {
    await expect(emptyState).toBeVisible();
  } else {
    await expect(emptyState).toBeHidden();
  }
});

test("streams the directory without shifting the layout", async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { __cls: number };
    state.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as LayoutShiftEntry[]) {
        if (!entry.hadRecentInput) {
          state.__cls += entry.value;
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  });

  await page.goto("/barbers");
  await expect(page.getByText("Loading barbers")).toBeHidden();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const cls = await page.evaluate(() => (window as unknown as { __cls?: number }).__cls ?? 0);

  expect(cls, "cumulative layout shift on /barbers").toBeLessThan(0.02);
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("keeps the fixed quick actions on the barbers page", async ({ page }) => {
    await page.goto("/barbers");

    const bar = page.getByRole("navigation", { name: "Quick actions" });

    await expect(bar).toBeVisible();
    await expect(bar.getByRole("link", { name: "Book" })).toHaveAttribute("href", "/book");
    await expect(bar.getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  test("does not scroll horizontally", async ({ page }) => {
    await page.goto("/barbers");
    await expect(page.getByText("Loading barbers")).toBeHidden();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });

    expect(overflow).toBeLessThanOrEqual(1);
  });
});
