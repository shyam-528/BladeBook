import { expect, test } from "@playwright/test";

test("home page loads with a single h1", async ({ page }) => {
  await page.goto("/");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("Haircuts and beard trims.");
});

test("home hero offers both ways in", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("link", { name: "Book a slot" })).toHaveAttribute("href", "/book");
  await page.getByRole("link", { name: "Join walk-in queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByRole("heading", { name: "Join the queue" })).toBeVisible();
});

test("home page shows the storefront sections", async ({ page }) => {
  await page.goto("/");

  const headings = page.getByRole("heading", { level: 2 });

  await expect(headings.filter({ hasText: "Popular services" })).toBeVisible();
  await expect(headings.filter({ hasText: "Your barber" })).toHaveCount(0);
  await expect(headings.filter({ hasText: "Gallery" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Reviews", exact: true })).toBeVisible();
  await expect(headings.filter({ hasText: "Find us" })).toBeVisible();

  // No reviews exist, so none are invented: the honest empty state appears.
  await expect(page.getByRole("heading", { name: "No reviews yet" })).toBeVisible();
});

test("home page is accessible: lang, skip link and main landmark", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  await expect(skipLink).toHaveAttribute("href", "#main-content");
  // Wait for Next to retire the loading landmark as the home page streams in.
  await expect(page.getByRole("heading", { name: "Haircuts and beard trims." })).toBeVisible();
  await expect(page.locator("main#main-content")).toHaveCount(1);
  await expect(page.locator("main#main-content")).toBeVisible();

  // The skip link is the first tab stop and becomes visible when focused.
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
});

test("home page renders the storefront chrome", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Book now" })).toHaveAttribute("href", "/book");
  await expect(page.getByRole("contentinfo")).toBeVisible();
});

test("home page publishes HairSalon structured data", async ({ page }) => {
  await page.goto("/");

  const script = page.locator('script[type="application/ld+json"]');

  await expect(script).toHaveCount(1);

  const data = JSON.parse((await script.textContent()) ?? "{}");

  expect(data["@type"]).toBe("HairSalon");
  expect(data.name).toBe("HoneyGlow");
  expect(data.telephone).toBe("+919538329732");
  expect(data.address.addressLocality).toBe("Walajapet");
  expect(data.openingHoursSpecification).toHaveLength(6);

  // No invented ratings, reviews, price ranges or images.
  expect(data.aggregateRating).toBeUndefined();
  expect(data.review).toBeUndefined();
  expect(data.priceRange).toBeUndefined();
  expect(data.image).toBeUndefined();
  expect(data.geo).toBeUndefined();
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("shows the fixed bottom bar with Book, Call and Directions", async ({ page }) => {
    await page.goto("/");

    const bar = page.getByRole("navigation", { name: "Quick actions" });

    await expect(bar).toBeVisible();
    await expect(bar.getByRole("link", { name: "Book" })).toHaveAttribute("href", "/book");
    await expect(bar.getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    await expect(bar.getByRole("link", { name: "Directions" })).toHaveAttribute(
      "href",
      /^https:\/\/www\.google\.com\/maps\/search\//,
    );

    // The desktop navigation collapses; the footer and bottom bar carry it.
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  });

  test("the fixed bottom bar does not cover the page content", async ({ page }) => {
    await page.goto("/");

    // Wait for the streamed data sections so the page height is final.
    await expect(page.getByText("Loading services")).toBeHidden();
    await expect(page.getByText("Loading barbers")).toBeHidden();

    await expect(page.getByRole("contentinfo")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Wait for the initial navigation and streamed layout to settle before
    // comparing the bottom edge. The bar must still clear the entire footer.
    await expect(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

      const barBox = await page.getByRole("navigation", { name: "Quick actions" }).boundingBox();
      const footerBox = await page.getByRole("contentinfo").boundingBox();

      expect(barBox).not.toBeNull();
      expect(footerBox).not.toBeNull();
      expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(barBox!.y + 1);
    }).toPass({ timeout: 5000 });
  });

  test("does not scroll horizontally", async ({ page }) => {
    await page.goto("/");

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });

    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test("carousel controls, sticky navigation and return to top work together", async ({ page }) => {
  await page.goto("/");
  const next = page.getByRole("button", { name: "Next slide" });
  await next.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "A sharper line for your beard.",
  );
  await next.press("ArrowLeft");
  await expect(page.getByRole("button", { name: "Show slide 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("heading", { name: "Find us" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("banner")).toBeInViewport();
  await page.getByRole("button", { name: "Back to top" }).click();
  await expect(page.getByRole("banner").getByRole("link", { name: "HoneyGlow" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});
test("the home appointment panel opens a fresh calendar for the selected service and barber", async ({
  page,
}) => {
  await page.goto("/");
  const form = page.locator(".chair-form");
  await expect(page.locator("#chair-title")).toBeVisible();
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL)
    test.skip((await form.count()) === 0, "Requires a published service");
  const service = form.getByRole("combobox", { name: "Service", exact: true });
  await service.selectOption({ label: "Beard trim" });
  const barber = form.getByRole("combobox", { name: "Barber", exact: true });
  await barber.selectOption({ index: 1 });
  await expect(form.getByRole("button", { name: "Choose a time" })).toBeEnabled();
  await expect(form.locator("time")).toHaveCount(0);
  await expect(form.getByRole("status")).toHaveText("₹120");
  const id = await service.inputValue(),
    staff = await barber.inputValue();
  const date = await form.locator('input[name="date"]').inputValue();
  await form.getByRole("button", { name: "Choose a time" }).click();
  await expect(page.getByRole("heading", { name: "Barber and time" })).toBeVisible();
  await expect(page.getByText("₹120 · 20 min", { exact: true })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get("service")).toBe(id);
  expect(url.searchParams.get("staff")).toBe(staff);
  expect(url.searchParams.get("date")).toBe(date);
  await expect(page.getByRole("timer")).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /^Beard trim,/ })).toBeChecked();
});
