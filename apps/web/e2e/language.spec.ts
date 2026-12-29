import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });

test("Tamil persists through streamed screens and keyboard navigation at 360px", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.goto("/");
  const switcher = page.getByRole("button", { name: "தமிழ்" });
  await switcher.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "ta");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("முடி வெட்டுதல்");
  const menu = page.getByRole("button", { name: "முதன்மை" });
  await menu.press("Enter");
  await expect(page.getByRole("navigation", { name: "முதன்மை" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  for (const [path, title] of [
    ["/services", "சேவைகள்"],
    ["/barbers", "சேவைகள்"],
    ["/gallery", "படத்தொகுப்பு"],
    ["/contact", "தொடர்பும் கொள்கைகளும்"],
    ["/policies/privacy", "தனியுரிமைக் கொள்கை"],
    ["/queue", "நேரடி வரிசை"],
    ["/my-bookings", "என் முன்பதிவுகள்"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
  }
  await page.goto("/admin/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("button", { name: "தமிழ்" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("language changes preserve a preselected service and the current booking step", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.goto("/");
  await page.getByRole("button", { name: "தமிழ்" }).click();
  const book = page.getByRole("link", { name: "முடி வெட்டுதல் முன்பதிவு" });
  await expect(book).toHaveAttribute("href", "/book?service=haircut");
  await book.click();
  await expect(page).toHaveURL(/\/book\?service=haircut$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "சேவையைத் தேர்வு செய்யவும்" })).toBeVisible();
  await expect(page.locator('input[name="booking-service"]:checked')).toHaveCount(1);
  await page.getByRole("button", { name: "தொடர்க" }).click();
  await expect(page.getByRole("heading", { name: "நிபுணரும் நேரமும்" })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Barber and time" })).toBeVisible();
  await expect(page.getByText("Haircut", { exact: true }).first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(errors).toEqual([]);
});
