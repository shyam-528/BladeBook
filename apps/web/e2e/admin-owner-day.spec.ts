import { readFileSync } from "node:fs";
import path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect as baseExpect, test, type Page } from "@playwright/test";

// Cold dev compiles are slow; the assertions are unchanged, only the wait.
const expect = baseExpect.configure({ timeout: 15_000 });

test.setTimeout(120_000);

/**
 * Phase 6 acceptance (docs/PHASES.md): the owner can run a full day - phone
 * booking, walk-in, check-in, payment view, cash-up - without developer help,
 * against the real local Supabase stack (no mocks).
 *
 * One day is one serial journey, so the steps share the database state they
 * create. The shop is closed on Tuesdays in the seed; when this runs on the
 * weekly off, the test opens the day first (hours rows for today only) so the
 * real slot engine can take a booking. That is data setup, not an app change.
 */

// --- local stack helpers (Playwright does not load Next.js env files) --------

function localEnv(): Record<string, string> {
  const candidates = [
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), "apps", "web", ".env.local"),
  ];

  for (const file of candidates) {
    try {
      const parsed: Record<string, string> = {};
      for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (match?.[1] !== undefined) {
          parsed[match[1]] = (match[2] ?? "").replace(/^"(.*)"$/, "$1");
        }
      }
      return parsed;
    } catch {
      // Try the next location.
    }
  }

  return {};
}

function requireEnv(name: string): string {
  const value = process.env[name] ?? localEnv()[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. Start the local stack and fill apps/web/.env.local.`);
  }
  return value;
}

function serviceClient(): SupabaseClient {
  return createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false } },
  );
}

// --- shop day ---------------------------------------------------------------

const SHOP_TIME_ZONE = "Asia/Kolkata";
const DEMO_PASSWORD = "demo-password-123";
const OWNER_EMAIL = "demo.owner@example.test";
const BARBER_A_ID = "d0000000-0000-4000-8000-000000000003";

function shopDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Sunday = 0, the numbering supabase/seed.sql uses for working_hours. */
function shopWeekday(now = new Date()): number {
  const short = new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TIME_ZONE,
    weekday: "short",
  }).format(now);
  const index = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(short);
  return index === -1 ? 0 : index;
}

/**
 * The seed closes the shop on Tuesdays. When the acceptance run lands on the
 * weekly off, give today the same hours as an open day (shop 07:00-20:00,
 * barber A 09:00-13:00 and 14:00-18:00) so the real slot engine can run.
 */
async function ensureTodayIsOpen(): Promise<void> {
  const db = serviceClient();
  const weekday = shopWeekday();

  const { data: shopRows, error: shopError } = await db
    .from("working_hours")
    .select("id")
    .is("staff_id", null)
    .eq("weekday", weekday);

  if (shopError) {
    throw new Error(`working_hours read failed: ${shopError.message}`);
  }

  if ((shopRows ?? []).length === 0) {
    const { error } = await db
      .from("working_hours")
      .insert({ staff_id: null, weekday, opens_at: "07:00", closes_at: "20:00" });
    if (error) {
      throw new Error(`opening the shop day failed: ${error.message}`);
    }
  }

  const { data: barberRows, error: barberError } = await db
    .from("working_hours")
    .select("id")
    .eq("staff_id", BARBER_A_ID)
    .eq("weekday", weekday);

  if (barberError) {
    throw new Error(`barber working_hours read failed: ${barberError.message}`);
  }

  if ((barberRows ?? []).length === 0) {
    const { error } = await db.from("working_hours").insert([
      { staff_id: BARBER_A_ID, weekday, opens_at: "09:00", closes_at: "13:00" },
      { staff_id: BARBER_A_ID, weekday, opens_at: "14:00", closes_at: "18:00" },
    ]);
    if (error) {
      throw new Error(`opening the barber day failed: ${error.message}`);
    }
  }
}

/** Removes only data this spec created on earlier runs, so it is repeatable. */
async function removeEarlierRuns(): Promise<void> {
  const db = serviceClient();
  const { data: customers, error } = await db
    .from("customers")
    .select("id")
    .like("full_name", "E2E Phone %");

  if (error) {
    throw new Error(`customer cleanup read failed: ${error.message}`);
  }

  const ids = (customers ?? []).map((row) => row.id as string);

  if (ids.length > 0) {
    // Completed visits have append-only loyalty entries and no longer block
    // the chair. Only clear active fixtures left by an interrupted run.
    const { error: deleteError } = await db
      .from("appointments")
      .delete()
      .in("customer_id", ids)
      .in("status", ["held", "confirmed", "checked_in", "in_service"]);
    if (deleteError) {
      throw new Error(`appointment cleanup failed: ${deleteError.message}`);
    }
  }

  const { error: queueError } = await db
    .from("walkin_queue")
    .delete()
    .like("guest_name", "E2E Walk-in %");

  if (queueError) {
    throw new Error(`walk-in cleanup failed: ${queueError.message}`);
  }
}

// --- journey data -----------------------------------------------------------

const stamp = Date.now().toString().slice(-6);
const CUSTOMER_NAME = `E2E Phone ${stamp}`;
const CUSTOMER_MOBILE = `9${String(Date.now()).slice(-9)}`;
const GUEST_NAME = `E2E Walk-in ${stamp}`;
const GUEST_MOBILE = `8${String(Date.now() + 7).slice(-9)}`;
const BOOKING_TIME = "15:00";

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

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await ensureTodayIsOpen();
  await removeEarlierRuns();
});

test("the owner runs a full day: phone booking, walk-in, check-in, cash-up, back office", async ({
  page,
}) => {
  // ---- Sign in -----------------------------------------------------------
  await signIn(page, OWNER_EMAIL);
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByText("Owner", { exact: true })).toBeVisible();
  await expect(page.getByText(`Signed in as Demo Owner`)).toBeVisible();

  // ---- Phone booking -----------------------------------------------------
  await page.getByRole("button", { name: "New booking" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "New booking" })).toBeVisible();

  await dialog.getByLabel("Customer name").fill(CUSTOMER_NAME);
  await dialog.getByLabel("Mobile number").fill(CUSTOMER_MOBILE);
  await dialog.getByLabel("Service").selectOption({ index: 1 });
  await dialog.getByLabel("Barber").selectOption({ label: "Demo Barber A" });
  await dialog.getByLabel("Date", { exact: true }).fill(shopDateKey());
  await dialog.getByLabel("Time", { exact: true }).fill(BOOKING_TIME);
  await dialog.getByRole("button", { name: "Create booking" }).click();

  await expect(dialog.getByText(new RegExp(`Booking created for ${CUSTOMER_NAME}`))).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  const appointment = page.locator("article").filter({ hasText: CUSTOMER_NAME });
  await expect(appointment).toBeVisible();
  // Pay at shop: the desk booking takes no online payment, so it shows unpaid.
  await expect(appointment.getByText("Pay at shop")).toBeVisible();
  await expect(appointment.getByText(/Source: Phone/)).toBeVisible();

  // ---- Check in, start, complete ----------------------------------------
  await appointment.getByRole("button", { name: "Check in" }).click();
  await expect(appointment.getByText("Checked in")).toBeVisible();
  await appointment.getByRole("button", { name: "Start" }).click();
  await expect(appointment.getByText("In service")).toBeVisible();
  await appointment.getByRole("button", { name: "Complete" }).click();
  await expect(appointment.getByText("Completed")).toBeVisible();

  // ---- Walk-in: join the public queue, then run it from Today ------------
  // The admin has no "add walk-in" form; the queue page is how a walk-in is
  // added, and the Today queue is where the desk starts and completes it.
  await page.goto("/queue");
  await page.getByLabel("Service").selectOption({ index: 1 });
  await page.getByLabel("Mobile number").fill(GUEST_MOBILE);
  await page.getByLabel("Name (optional)").fill(GUEST_NAME);
  await page.getByRole("button", { name: "Join queue" }).click();
  await expect(page.getByRole("heading", { name: "You are in line" })).toBeVisible();

  await page.goto("/admin");
  const walkin = page.locator("article").filter({ hasText: GUEST_NAME });
  await expect(walkin).toBeVisible();
  await walkin.getByLabel("Barber").selectOption({ label: "Demo Barber A" });
  await walkin.getByRole("button", { name: "Start" }).click();
  await expect(walkin.getByRole("button", { name: "Complete" })).toBeVisible();
  await walkin.getByRole("button", { name: "Complete" }).click();
  // Completed walk-ins leave the active queue.
  await expect(walkin).toHaveCount(0);

  // ---- Money: the unpaid balance and the cash-up reflect pay-at-shop ----
  await page.goto("/admin/money?tab=cashup");
  await expect(page.getByRole("heading", { level: 1, name: "Money" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Cash-up" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "By method" })).toBeVisible();

  const unpaidRow = page.getByRole("row").filter({ hasText: CUSTOMER_NAME });
  await expect(unpaidRow).toBeVisible();
  await expect(unpaidRow).toContainText("Completed");
  await expect(unpaidRow).toContainText("₹200");
  await expect(unpaidRow).toContainText("₹0");

  // No online payment exists for a pay-at-shop booking.
  await page.goto("/admin/money?tab=payments");
  await expect(
    page.getByRole("heading", { level: 2, name: "Payments", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: CUSTOMER_NAME })).toHaveCount(0);

  // ---- The owner opens every back-office area without an error ----------
  const areas = [
    "/admin/manage",
    "/admin/manage/inventory",
    "/admin/customers",
    "/admin/automations",
    "/admin/insights",
    "/admin/insights/reports",
    "/admin/audit",
    "/admin/settings",
  ];

  for (const area of areas) {
    await page.goto(area);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page).not.toHaveURL(/\/admin\/denied/);
    expect(new URL(page.url()).pathname.startsWith(area)).toBe(true);
    await expect(page.getByText(/No access/)).toHaveCount(0);
    await expect(page.getByText(/could not load|couldn't load/i)).toHaveCount(0);
  }
});

test("desk moves a future appointment and cancels it at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, OWNER_EMAIL);
  const openDays = [4, 5, 6, 7]
    .map((offset) => new Date(Date.now() + offset * 86_400_000))
    .filter((date) => shopWeekday(date) !== 2)
    .map((date) => shopDateKey(date));
  const first = openDays[0]!;
  const second = openDays[1]!;
  await page.getByLabel("Schedule date").fill(first);
  await page.getByRole("button", { name: "View day" }).click();
  await expect(page.getByRole("heading", { name: "Appointment schedule" })).toBeVisible();
  await page.getByRole("button", { name: "New booking" }).click();
  const dialog = page.getByRole("dialog");
  const name = `E2E Phone move ${stamp}`;
  await dialog.getByLabel("Customer name").fill(name);
  await dialog.getByLabel("Mobile number").fill(`9${String(Date.now()).slice(-9)}`);
  await dialog.getByLabel("Service").selectOption({ index: 1 });
  await dialog.getByLabel("Barber").selectOption({ label: "Demo Barber A" });
  await expect(dialog.getByLabel("Date", { exact: true })).toHaveValue(first);
  await dialog.getByLabel("Time", { exact: true }).fill("11:00");
  await dialog.getByRole("button", { name: "Create booking" }).click();
  await expect(dialog.getByText(/Booking created for/)).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  const card = page.locator("article").filter({ hasText: name });
  await expect(card.getByRole("button", { name: "Check in" })).toHaveCount(0);
  await card.getByRole("button", { name: "Reschedule" }).click();
  await dialog.getByLabel("New date").fill(second);
  await dialog.locator("button[aria-pressed]").first().click();
  await expect(dialog.getByText(/New time/)).toBeVisible();
  await dialog.getByRole("button", { name: "Move booking" }).click();
  await expect(page.getByText(/Booking moved to/)).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByRole("link", { name: "View new day" }).click();
  await expect(page.getByLabel("Schedule date")).toHaveValue(second);
  await card.getByRole("button", { name: "Cancel booking" }).click();
  await dialog.getByRole("button", { name: "Keep booking" }).click();
  await expect(card.getByText("Confirmed")).toBeVisible();
  await card.getByRole("button", { name: "Cancel booking" }).click();
  await dialog.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(card.getByText("Cancelled", { exact: true })).toBeVisible();
  await page.reload();
  await expect(card.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Reschedule" })).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1);
});

test("owner adds stock and checks the weekly report at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, OWNER_EMAIL);
  await page.goto("/admin/manage/inventory");
  const sku = "TEST-" + Date.now();
  await page.getByRole("button", { name: "Add product" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Product name").fill(sku);
  await dialog.getByLabel("SKU").fill(sku);
  await dialog.getByLabel("Unit price").fill("99.05");
  await dialog.getByLabel("Reorder level").fill("3");
  await dialog.getByRole("button", { name: "Save" }).click();
  const reorder = page.getByRole("link", { name: new RegExp(sku) });
  await expect(reorder).toBeVisible();
  await page.getByRole("button", { name: "Record movement for " + sku }).click();
  await dialog.getByLabel("Change in units").fill("3");
  await dialog.getByRole("button", { name: "Record movement" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(reorder).toHaveCount(0);
  await expect(
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: sku }) }),
  ).toContainText("3 on hand");
  await expect(page.getByText(sku + " · Purchase")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.goto("/admin/insights/reports");
  await expect(page.getByRole("heading", { name: "Weekly report" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
