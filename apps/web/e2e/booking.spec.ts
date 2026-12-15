import { expect, test } from "@playwright/test";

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

/**
 * Full flow: only runs when the local catalogue and at least one free slot
 * exist (the same runtime-conditional pattern as services.spec.ts).
 */
test("completes a booking against the local catalogue", async ({ page }) => {
  await page.goto("/book");

  const radios = page.locator('input[name="booking-service"]');

  test.skip((await radios.count()) === 0, "No service rows without a configured catalogue");

  await page.locator('label:has(input[name="booking-service"])').first().click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Barber and time" })).toBeVisible();

  const slot = page.locator('button[aria-label$=", available"]').first();

  test.skip((await slot.count()) === 0, "No free slots for today in the local catalogue");

  await slot.click();
  await expect(page.getByRole("timer")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Confirm" })).toBeVisible();

  // A fresh number per run: the same mobile would hit the upcoming-booking limit.
  const mobile = `9${String(Date.now()).slice(-9)}`;

  await page.getByLabel("Mobile number").fill(mobile);
  await page.getByRole("button", { name: "Send code" }).click();

  const devLine = page.getByText(/The code is \d{6}/);

  await expect(devLine).toBeVisible();
  const code = (await devLine.innerText()).match(/\d{6}/)?.[0] ?? "";

  await page.getByLabel("One-time code").fill(code);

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
});
