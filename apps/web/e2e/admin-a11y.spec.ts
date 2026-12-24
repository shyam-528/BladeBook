import { expect as baseExpect, test, type Locator, type Page } from "@playwright/test";

// Cold dev compiles are slow; the assertions are unchanged, only the wait.
const expect = baseExpect.configure({ timeout: 15_000 });

test.setTimeout(120_000);

/**
 * Accessibility spot checks for the admin area (docs/UX-JOURNEYS.md §7):
 * one h1 per page, landmarks, the skip link as the first focusable element,
 * keyboard-operable dialogs with focus return, 44 px interactive targets and
 * labelled form fields.
 */

const DEMO_PASSWORD = "demo-password-123";
const OWNER_EMAIL = "demo.owner@example.test";

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/admin/login?next=%2Fadmin");
  const emailInput = page.getByLabel("Email");
  const passwordInput = page.getByLabel("Password");
  const submit = page.getByRole("button", { name: "Sign in" });

  // A cold dev compile can hydrate the form after the first fill and clear the
  // values, so a submit may answer the validation error. Retrying on the
  // hydrated form is deterministic; the assertion is still a real sign-in.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await emailInput.fill(email);
    await passwordInput.fill(DEMO_PASSWORD);
    await submit.click();

    try {
      await page.waitForURL((url) => url.pathname === "/admin", { timeout: 15_000 });
      return;
    } catch {
      if (new URL(page.url()).pathname === "/admin") {
        return;
      }
    }
  }

  throw new Error("staff sign-in did not reach /admin");
}

async function expectOneH1(page: Page): Promise<void> {
  // Role-based lookup ignores hidden nodes (Next keeps the previous route in a
  // hidden Activity boundary), so this counts the accessible h1 of this page.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function expectMinTouchTarget(locator: Locator): Promise<void> {
  // The form can be replaced during hydration. Measure the visible control.
  await expect(locator).toBeVisible();
  await expect
    .poll(async () => {
      const box = await locator.boundingBox();
      return box ? Math.min(box.height, box.width) : 0;
    })
    .toBeGreaterThanOrEqual(44);
}

test("staff sign-in: one h1, main landmark, skip link first, labelled fields, 44 px submit", async ({
  page,
}) => {
  await page.goto("/admin/login");

  await expectOneH1(page);
  await expect(page.getByRole("main")).toBeVisible();

  // The skip link is the first focusable element and points at the main area.
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toHaveAttribute("href", "#main-content");

  // Visible labels for both fields.
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();

  await expectMinTouchTarget(page.getByRole("button", { name: "Sign in" }));
});

test("owner Today: one h1, header/nav/main landmarks, 44 px nav links, keyboard dialog with focus return", async ({
  page,
}) => {
  await signIn(page, OWNER_EMAIL);
  await expectOneH1(page);

  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Admin sections" })).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();

  const navLinks = page.getByRole("navigation", { name: "Admin sections" }).getByRole("link");
  const linkCount = await navLinks.count();
  expect(linkCount).toBeGreaterThan(0);
  for (let index = 0; index < linkCount; index += 1) {
    await expectMinTouchTarget(navLinks.nth(index));
  }

  // Keyboard: Enter on the trigger opens the dialog, focus moves inside,
  // Escape closes it and focus returns to the trigger.
  const trigger = page.getByRole("button", { name: "New booking" });
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const focusInside = await page.evaluate(() => {
    const element = document.querySelector('[role="dialog"]');
    return element?.contains(document.activeElement) ?? false;
  });
  expect(focusInside).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("owner Money: one h1, captioned tables, 44 px tabs and labelled expense form", async ({
  page,
}) => {
  await signIn(page, OWNER_EMAIL);

  await page.goto("/admin/money?tab=cashup");
  await expectOneH1(page);

  const tabs = page.getByRole("navigation", { name: "Money sections" }).getByRole("link");
  const tabCount = await tabs.count();
  expect(tabCount).toBeGreaterThan(0);
  for (let index = 0; index < tabCount; index += 1) {
    await expectMinTouchTarget(tabs.nth(index));
  }

  // Every table has a caption (visible or screen-reader only).
  // Hidden nodes are excluded: Next keeps a streamed skeleton table in the
  // DOM after the content arrives, and it is not exposed to assistive tech.
  const tables = page.locator("table:visible");
  const tableCount = await tables.count();
  expect(tableCount).toBeGreaterThan(0);
  for (let index = 0; index < tableCount; index += 1) {
    await expect(tables.nth(index).locator("caption")).toHaveCount(1);
  }

  // The expense form (owner) labels each field.
  await page.goto("/admin/money?tab=expenses");
  await expect(page.getByRole("heading", { name: "Record an expense" })).toBeVisible();
  await expect(page.getByLabel("Date")).toBeVisible();
  await expect(page.getByLabel("Category")).toBeVisible();
  await expect(page.getByLabel("Amount (₹)")).toBeVisible();
  await expect(page.getByLabel("Note")).toBeVisible();
});
