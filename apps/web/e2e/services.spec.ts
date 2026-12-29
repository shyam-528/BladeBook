import { expect, test } from "@playwright/test";

test("services page loads with a single h1", async ({ page }) => {
  await page.goto("/services");

  const heading = page.getByRole("heading", { level: 1 });

  await expect(heading).toHaveCount(1);
  await expect(
    page.getByRole("main").getByRole("link", { name: "Make an appointment" }),
  ).toHaveAttribute("href", "/book");
  await expect(heading).toHaveText("Barbershop Services");
});

test("services page resolves its catalogue region", async ({ page }) => {
  await page.goto("/services");

  await expect(page.getByText("Loading services")).toBeHidden();

  // With the seeded local database the list appears; without a Supabase
  // environment the honest empty state must appear instead of fake rows.
  const emptyState = page.getByRole("heading", { name: "No services are listed right now" });
  const bookLinks = page.locator("#services-list").getByRole("link", { name: /^Book / });

  // A hidden fallback can mean the first chunk has not arrived yet.
  await expect(bookLinks.first().or(emptyState)).toBeVisible();
  if ((await bookLinks.count()) === 0) {
    await expect(emptyState).toBeVisible();
  } else {
    await expect(emptyState).toBeHidden();
  }
});

test("every book link carries the selected service", async ({ page }) => {
  await page.goto("/services");
  await expect(page.getByText("Loading services")).toBeHidden();

  const bookLinks = page.locator("#services-list").getByRole("link", { name: /^Book / });
  const count = await bookLinks.count();

  test.skip(count === 0, "No service rows without a configured catalogue");

  await expect(page.locator("#services-list")).not.toContainText(
    /Next opening|Checking openings|\d+ min/,
  );
  await expect(page.locator("#services-list .menu-card")).toHaveCount(count);
  for (let index = 0; index < count; index += 1) {
    await expect(bookLinks.nth(index)).toHaveAttribute("href", /^\/book\?service=[a-z0-9-]+$/);
  }
});

test("a service card carries the selection into booking without reserving a time", async ({
  page,
}) => {
  await page.goto("/services");
  const haircut = page.getByRole("link", { name: "Book Haircut", exact: true });
  await expect(page.locator("#services-list, .menu-band h2").first()).toBeVisible();
  test.skip(!(await haircut.count()), "Requires a published Haircut service");
  await haircut.click();
  await expect(page).toHaveURL(/\/book\?service=haircut$/, { timeout: 15000 });
  await expect(page.getByRole("checkbox", { name: /^Haircut/ })).toBeChecked();
  await expect(page.getByRole("timer")).toHaveCount(0);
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

test("local demo services have a price, duration and qualified barber in booking", async ({
  page,
  request,
}) => {
  await page.goto("/book");
  await expect(page.getByRole("heading", { name: "Choose service" })).toBeVisible();
  const choices = page.locator('input[name="booking-service"]');
  const more = page.getByRole("button", { name: /^See more/ });
  test.skip(!(await more.count()), "Requires the extended local demo menu");
  await expect(choices).toHaveCount(4);
  await expect(more).toHaveText("See more (8)");
  await more.click();
  await expect(page.getByRole("checkbox", { name: /^Head Massage,/ })).toBeFocused();
  const menu = [
    ["haircut", "Haircut", 20000, 30],
    ["beard-trim", "Beard trim", 12000, 20],
    ["smooth-shave", "Smooth Shave", 10000, 15],
    ["face-mask", "Face Masking", 15000, 20],
    ["head-massage", "Head Massage", 15000, 20],
    ["hair-colour", "Hair Colouring", 50000, 45],
    ["hair-straightening", "Hair Straightening", 100000, 90],
    ["bright-facial", "Bright Facial", 50000, 45],
    ["hair-spa", "Hair Spa", 40000, 45],
    ["de-tan", "De-tan", 30000, 25],
    ["threading", "Threading", 5000, 10],
    ["hair-wash", "Hair Wash", 10000, 10],
  ] as const;
  await expect(choices).toHaveCount(menu.length);
  for (const [slug, name, pricePaise, durationMinutes] of menu) {
    const charge = "₹" + (pricePaise / 100).toLocaleString("en-IN");
    await expect(
      page.getByRole("checkbox", {
        name: name + ", " + charge + ", " + durationMinutes + " minutes",
        exact: true,
      }),
    ).toHaveCount(1);
    const response = await request.get("/api/v1/availability/next?service=" + slug);
    expect(response.ok()).toBe(true);
    const { data } = await response.json();
    expect(data.service).toMatchObject({ slug, pricePaise, durationMinutes });
    expect(data.eligibleStaffIds.length).toBeGreaterThan(0);
  }
  await expect(page.getByRole("timer")).toHaveCount(0);
});
