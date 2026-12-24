import { readFileSync } from "node:fs";
import path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect as baseExpect, test, type Page } from "@playwright/test";

// Cold dev compiles are slow; the assertions are unchanged, only the wait.
const expect = baseExpect.configure({ timeout: 15_000 });

test.setTimeout(120_000);

/**
 * Phase 6 acceptance (docs/PHASES.md): permission tests pass, against the real
 * local Supabase stack.
 *
 * The role matrix is checked three ways per role:
 *  1. the navigation the role is offered,
 *  2. a direct URL to every guarded area (the server guard, not the hidden link),
 *  3. the data layer: the role's own Supabase session (RLS) can read only what
 *     it may, a forbidden insert/update writes nothing, and the service role
 *     confirms the rows are unchanged.
 *
 * The seed has one barber, so the test adds a second barber and one appointment
 * per barber today (fixed ids, idempotent) to check barber isolation.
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

function anonClient(): SupabaseClient {
  return createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A client holding a real staff session, so RLS applies to the queries. */
async function signedInClient(email: string): Promise<SupabaseClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) {
    throw new Error(`Supabase sign-in for ${email} failed: ${error.message}`);
  }
  return client;
}

// --- fixtures ---------------------------------------------------------------

const SHOP_TIME_ZONE = "Asia/Kolkata";
const DEMO_PASSWORD = "demo-password-123";
const STAFF = {
  receptionist: "demo.receptionist@example.test",
  barberA: "demo.barber.a@example.test",
} as const;
const BARBER_A_ID = "d0000000-0000-4000-8000-000000000003";
const BARBER_B_ID = "d0000000-0000-4000-8000-000000000004";
const CUSTOMER_1_ID = "d0000000-0000-4000-8000-000000000011";
const CUSTOMER_2_ID = "d0000000-0000-4000-8000-000000000012";
const HAIRCUT_ID = "d0000000-0000-4000-8000-000000000021";
const APPOINTMENT_A_ID = "d0000000-0000-4000-8000-000000000097";
const APPOINTMENT_B_ID = "d0000000-0000-4000-8000-000000000098";

function shopDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function shopInstant(time: string, now = new Date()): string {
  return `${shopDateKey(now)}T${time}:00+05:30`;
}

function dayWindow(now = new Date()): { from: string; to: string } {
  const from = shopInstant("00:00", now);
  const to = new Date(new Date(from).getTime() + 24 * 60 * 60 * 1000).toISOString();
  return { from, to };
}

async function ensureAppointment(
  db: SupabaseClient,
  id: string,
  customerId: string,
  staffId: string,
  time: string,
): Promise<void> {
  const { data: existing, error } = await db
    .from("appointments")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error(`appointment fixture read failed: ${error.message}`);
  }

  if (existing !== null) {
    if (existing.status === "held") {
      await db.from("appointments").update({ status: "confirmed" }).eq("id", id);
    }
    return;
  }

  const startsAt = shopInstant(time);
  const blockedUntil = new Date(new Date(startsAt).getTime() + 35 * 60 * 1000).toISOString();
  const { error: insertError } = await db.from("appointments").insert({
    id,
    customer_id: customerId,
    staff_id: staffId,
    starts_at: startsAt,
    blocked_until: blockedUntil,
    duration_minutes: 30,
    price_paise: 20000,
    notes: "E2E permission fixture (synthetic)",
  });

  if (insertError) {
    throw new Error(`appointment fixture insert failed: ${insertError.message}`);
  }

  const { error: confirmError } = await db
    .from("appointments")
    .update({ status: "confirmed" })
    .eq("id", id);

  if (confirmError) {
    throw new Error(`appointment fixture confirm failed: ${confirmError.message}`);
  }

  await db.from("appointment_services").insert({
    appointment_id: id,
    service_id: HAIRCUT_ID,
    service_name: "Haircut",
    price_paise: 20000,
    duration_minutes: 30,
  });
}

/**
 * Second barber + one appointment each, so barber A has something of their own
 * and something that must stay hidden. The seed only ships one barber.
 */
async function ensureTwoBarberDay(): Promise<void> {
  const db = serviceClient();
  const { data: role, error: roleError } = await db
    .from("roles")
    .select("id")
    .eq("code", "barber")
    .single();

  if (roleError || role === null) {
    throw new Error(`barber role read failed: ${roleError?.message ?? "no row"}`);
  }

  const { error: staffError } = await db.from("staff").upsert(
    {
      id: BARBER_B_ID,
      role_id: role.id,
      display_name: "Demo Barber B",
      is_active: true,
      is_bookable: false,
      sort_order: 5,
    },
    { onConflict: "id" },
  );

  if (staffError) {
    throw new Error(`second barber fixture failed: ${staffError.message}`);
  }

  await ensureAppointment(db, APPOINTMENT_A_ID, CUSTOMER_1_ID, BARBER_A_ID, "17:00");
  await ensureAppointment(db, APPOINTMENT_B_ID, CUSTOMER_2_ID, BARBER_B_ID, "16:00");
}

// --- UI helpers -------------------------------------------------------------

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

async function expectDenied(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/admin\/denied/);
  await expect(page.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
}

async function countExpenses(): Promise<number> {
  const db = serviceClient();
  const { count, error } = await db.from("expenses").select("id", { count: "exact", head: true });
  if (error) {
    throw new Error(`expense count failed: ${error.message}`);
  }
  return count ?? 0;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await ensureTwoBarberDay();
});

test("receptionist: Today, Customers and Money open; Manage, Automations, Insights, Audit, Settings are denied and nothing is written", async ({
  page,
}) => {
  await signIn(page, STAFF.receptionist);
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByText("Receptionist", { exact: true })).toBeVisible();

  // Navigation offers exactly the receptionist areas.
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  await expect(nav.getByRole("link", { name: "Today" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Customers" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Money" })).toBeVisible();
  for (const name of ["Manage", "Automations", "Insights", "Audit log", "Settings"]) {
    await expect(nav.getByRole("link", { name })).toHaveCount(0);
  }

  // The areas it may open really open.
  await page.goto("/admin/money");
  await expect(page.getByRole("heading", { level: 1, name: "Money" })).toBeVisible();
  await page.goto("/admin/customers");
  await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();

  // Every other area is denied by the server, not only hidden in the nav.
  for (const area of [
    "manage",
    "manage/inventory",
    "automations",
    "insights",
    "insights/reports",
    "audit",
    "settings",
  ]) {
    await page.goto(`/admin/${area}`);
    await expectDenied(page);
  }

  // A tab the role may not open falls back instead of rendering expenses.
  await page.goto("/admin/money?tab=expenses");
  await expect(page.getByRole("heading", { level: 2, name: "Payments", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Record an expense" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Expenses" })).toHaveCount(0);

  // Direct write attempt with the receptionist's own session: RLS refuses it.
  const before = await countExpenses();
  const session = await signedInClient(STAFF.receptionist);
  const { error: insertError } = await session.from("expenses").insert({
    category: "E2E forbidden",
    amount_paise: 100,
    note: "A receptionist must not be able to write this",
  });
  expect(insertError).not.toBeNull();
  expect(await countExpenses()).toBe(before);

  // The allowed route handler still answers: the receptionist may export money.
  const exportResponse = await page.request.get(
    `/admin/money/export?from=${shopDateKey()}&to=${shopDateKey()}`,
  );
  expect(exportResponse.status()).toBe(200);
  expect(exportResponse.headers()["content-type"]).toContain("text/csv");
});

test("barber: Today opens with only their own chair; every other area is denied and no other barber's data is readable or writable", async ({
  page,
}) => {
  await signIn(page, STAFF.barberA);
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByText("Showing your own chair only.")).toBeVisible();
  await expect(page.getByText("Barber", { exact: true })).toBeVisible();

  // Own chair is shown (positive control) and the other barber's column is not.
  await expect(page.getByRole("heading", { level: 2, name: "Demo Barber A" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Demo Barber B" })).toHaveCount(0);
  await expect(page.getByText("Test Customer 1")).toBeVisible();
  await expect(page.getByText("Test Customer 2")).toHaveCount(0);

  // No desk powers in the UI.
  await expect(page.getByRole("button", { name: "New booking" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Call next" })).toHaveCount(0);
  const seededWalkin = page.locator("article").filter({ hasText: "Demo Walk-in Guest" });
  await expect(seededWalkin.getByRole("button", { name: "Start" })).toHaveCount(0);
  await expect(seededWalkin.getByRole("button", { name: "Complete" })).toHaveCount(0);
  await expect(seededWalkin.getByRole("button", { name: "Remove" })).toHaveCount(0);

  // Barber navigation is Today only.
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  await expect(nav.getByRole("link")).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "Today" })).toBeVisible();

  for (const area of [
    "manage",
    "manage/inventory",
    "customers",
    "automations",
    "money",
    "insights",
    "insights/reports",
    "audit",
    "settings",
  ]) {
    await page.goto(`/admin/${area}`);
    await expectDenied(page);
  }

  // Direct route-handler call: the guard redirects before any export.
  const exportResponse = await page.request.get(
    `/admin/money/export?from=${shopDateKey()}&to=${shopDateKey()}`,
    { maxRedirects: 0 },
  );
  expect(exportResponse.status()).toBeGreaterThanOrEqual(300);
  expect(exportResponse.status()).toBeLessThan(400);
  expect(exportResponse.headers()["location"]).toContain("/admin/denied");

  // Data level: the barber's own Supabase session sees only their own rows.
  const db = serviceClient();
  const { from, to } = dayWindow();
  const { data: allToday, error: allError } = await db
    .from("appointments")
    .select("id, staff_id")
    .gte("starts_at", from)
    .lt("starts_at", to);
  if (allError) {
    throw new Error(`fixture verification failed: ${allError.message}`);
  }
  expect(allToday?.some((row) => row.id === APPOINTMENT_A_ID)).toBe(true);
  expect(allToday?.some((row) => row.id === APPOINTMENT_B_ID)).toBe(true);

  const barber = await signedInClient(STAFF.barberA);
  const { data: visible, error: readError } = await barber
    .from("appointments")
    .select("id, staff_id")
    .gte("starts_at", from)
    .lt("starts_at", to);

  expect(readError).toBeNull();
  expect(visible?.some((row) => row.id === APPOINTMENT_B_ID)).toBe(false);
  expect(visible?.some((row) => row.id === APPOINTMENT_A_ID)).toBe(true);
  expect(visible?.every((row) => row.staff_id === BARBER_A_ID)).toBe(true);

  // Forbidden write 1: no expense insert from a barber session.
  const before = await countExpenses();
  const { error: expenseError } = await barber.from("expenses").insert({
    category: "E2E forbidden",
    amount_paise: 100,
    note: "A barber must not be able to write this",
  });
  expect(expenseError).not.toBeNull();
  expect(await countExpenses()).toBe(before);

  // Forbidden write 2: updating another barber's appointment changes nothing.
  const { data: changed } = await barber
    .from("appointments")
    .update({ status: "checked_in" })
    .eq("id", APPOINTMENT_B_ID)
    .select("id");
  expect(changed ?? []).toHaveLength(0);

  const { data: other } = await db
    .from("appointments")
    .select("status")
    .eq("id", APPOINTMENT_B_ID)
    .single();
  expect(other?.status).toBe("confirmed");
});
