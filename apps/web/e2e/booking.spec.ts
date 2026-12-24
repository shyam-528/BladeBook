import { expect, test, type Page } from "@playwright/test";

async function enterDemoCode(page: Page, mobile: string) {
  await page.getByLabel("Mobile number").fill(mobile);
  await page.getByRole("button", { name: "Send code" }).click();
  const devLine = page.getByText(/The code is \d{6}/);
  await expect(devLine).toBeVisible({ timeout: 15_000 });
  const code = (await devLine.innerText()).match(/\d{6}/)?.[0] ?? "";
  await page.getByLabel("One-time code").fill(code);
}

/**
 * Booking flow entry states. Without a configured Supabase environment the
 * catalogue is empty and the page must show its honest empty state; with the
 * seeded local database the full flow is exercised at the end.
 */

test("book page renders the flow with one h1 and the step indicator", async ({ page }) => {
  await page.goto("/book");

  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

  const steps = page.getByRole("navigation", { name: "Booking steps" });

  await expect(steps).toBeVisible();
  await expect(steps.getByText("Step 1 of 3")).toBeAttached();
  await expect(page.getByRole("heading", { level: 2, name: "Choose service" })).toBeVisible();
});

test("book page offers the shop phone when the catalogue is empty", async ({ page }) => {
  await page.goto("/book");
  await expect(page.getByRole("heading", { name: "Choose service" })).toBeVisible();

  const radios = page.locator('input[name="booking-service"]');

  if ((await radios.count()) === 0) {
    await expect(
      page.getByRole("heading", { name: "Booking is unavailable right now" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Call the shop" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  } else {
    await expect(
      page.getByRole("heading", { name: "Booking is unavailable right now" }),
    ).toBeHidden();
  }
});

test("book page keeps its own sticky action instead of the storefront bar", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/book");

  await expect(page.getByRole("navigation", { name: "Quick actions" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
});

test("books, reschedules and cancels against the local catalogue", async ({ page, baseURL }) => {
  test.skip(
    !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(baseURL ?? ""),
    "Local fake OTP only",
  );
  test.setTimeout(90_000);
  await page.goto("/book");
  await expect(page.getByRole("heading", { name: "Choose service" })).toBeVisible();

  const radios = page.locator('input[name="booking-service"]');

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    test.skip((await radios.count()) === 0, "No service rows without a configured catalogue");
  }

  await page.locator('label:has(input[name="booking-service"])').first().click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Barber and time" })).toBeVisible();

  // Select a future open day, even after closing or during the cancellation window.
  const dates = page.locator('[aria-labelledby="date-label"] button');
  const times = page
    .locator("div[aria-busy]")
    .filter({ has: page.getByRole("heading", { level: 3 }) })
    .first();
  await expect(times).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  let date = "";
  for (let index = 2; index <= 8; index++) {
    const day = dates.nth(index);
    if (await day.isDisabled()) continue;
    const response = page.waitForResponse(
      (res) => res.url().includes("/api/v1/availability?") && res.ok(),
    );
    await day.click();
    const url = new URL((await response).url());
    await expect(times).toHaveAttribute("aria-busy", "false");
    const slots = page.locator('button[aria-label$=", available"]');
    if ((await slots.count()) < 2) continue;
    date = url.searchParams.get("date") ?? "";
    await slots.first().click();
    break;
  }
  expect(date, "Seeded catalogue needs a future day with at least two slots").not.toBe("");
  await expect(page.getByRole("timer")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Confirm" })).toBeVisible();

  // A fresh number per run: the same mobile would hit the upcoming-booking limit.
  const mobile = `9${String(Date.now()).slice(-9)}`;

  await enterDemoCode(page, mobile);

  // Both consents start unticked (SPEC §2 rule 4).
  await expect(page.getByRole("checkbox", { name: "WhatsApp booking updates" })).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Offers and rebooking messages (optional)" }),
  ).not.toBeChecked();

  await page.getByRole("button", { name: "Confirm booking" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Booking confirmed" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("link", { name: "Manage booking" })).toHaveAttribute(
    "href",
    "/my-bookings",
  );
  await page.getByRole("link", { name: "Manage booking" }).click();
  await enterDemoCode(page, mobile);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Reschedule" }).click();
  const dialog = page.getByRole("dialog");
  const newTimes = page.waitForResponse((res) => {
    const url = new URL(res.url());
    return (
      url.pathname === "/api/v1/availability" && url.searchParams.get("date") === date && res.ok()
    );
  });
  await dialog.getByLabel("New date").fill(date);
  await newTimes;
  await expect(dialog.locator("div[aria-busy]")).toHaveAttribute("aria-busy", "false");
  await dialog.locator("button[aria-pressed]").last().click();
  await dialog.getByRole("button", { name: "Move booking" }).click();
  await expect(page.getByText(/Your booking was moved/)).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Booking cancelled.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("No upcoming bookings.")).toBeVisible();
});
