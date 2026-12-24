#!/usr/bin/env node
/**
 * Phase 3 acceptance checks against a real local stack
 * (Supabase PostgreSQL + the Next.js server), no mocks.
 *
 * What it verifies (docs/PHASES.md Phase 3, docs/SPEC.md §6 and §12):
 *   1. Concurrency: 50 SIMULTANEOUS POST /api/v1/holds for the same
 *      service/staff/slot produce exactly one 201, 49 x 409 SLOT_TAKEN, no 5xx,
 *      and exactly one appointment row for the slot in the database.
 *      Phase 8: --availability-load adds parallel reads. --confirm-winner
 *      also confirms the single hold on the disposable development stack.
 *   2. Edge cases: lunch-break gap, Tuesday weekly off, closed holiday,
 *      clean-up buffer (a slot that overlaps only the buffer is rejected, the
 *      next grid slot is accepted) and closing time.
 *   3. OTP environment rule: in production the response and the server log
 *      never contain the 6-digit code. Only development responses contain it.
 *
 * ---------------------------------------------------------------------------
 * HOW TO RUN (PowerShell, from the repository root)
 * ---------------------------------------------------------------------------
 *   pnpm db:start
 *   pnpm db:reset
 *   pnpm db:seed
 *   pnpm build
 *
 *   # Environment for the server and this script. `pnpm exec supabase status -o env`
 *   # prints API_URL, ANON_KEY and SERVICE_ROLE_KEY; the app expects these names:
 *   $env:NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321"      # API_URL
 *   $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = "<local anon key>"       # ANON_KEY
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<local service_role key>"   # SERVICE_ROLE_KEY
 *
 *   # Production server on port 3100 (the concurrency test needs it):
 *   $env:PORT = "3100"
 *   pnpm start *> C:\path\to\prod-server.log
 *
 *   $env:BASE_URL = "http://localhost:3100"
 *   $env:SERVER_LOG = "C:\path\to\prod-server.log"   # optional (OTP log checks)
 *   node tests/phase3-acceptance/run.mjs
 *
 *   # Development OTP check (needs a dev server instead; NODE_ENV=development):
 *   $env:PORT = "3001"
 *   pnpm dev *> C:\path\to\dev-server.log
 *   $env:BASE_URL = "http://localhost:3001"
 *   $env:SERVER_LOG = "C:\path\to\dev-server.log"
 *   node tests/phase3-acceptance/run.mjs --otp-dev
 *
 * Flags (default is --all = concurrency + edges + otp-prod):
 *   --all | --concurrency | --edges | --otp-prod | --otp-dev
 *
 * Notes:
 *   - Rate limiting is per IP (10 booking attempts per IP per hour). The
 *     concurrency test sends 50 distinct X-Forwarded-For values (198.51.100.1-50)
 *     so the hourly bucket cannot mask the slot concurrency check, and clears
 *     those rate-limit rows before and after the run.
 *   - The script removes its own fixtures: holds are released, their rows
 *     deleted, the temporary holiday row deleted and the test rate-limit
 *     events cleared. A fresh `pnpm db:reset && pnpm db:seed` is still the
 *     cleanest starting point.
 *   - Exit code 0 only when every check passes.
 */

import { readFile } from "node:fs/promises";

const BASE = (process.env.BASE_URL ?? "http://localhost:3100").replace(/\/+$/, "");
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const SERVER_LOG = process.env.SERVER_LOG ?? "";

const TIME_ZONE = "Asia/Kolkata";
const CONCURRENCY = 50;
const TEST_IP_PREFIX = "198.51.100.";

const flags = new Set(process.argv.slice(2));
const runAll = flags.size === 0 || flags.has("--all");
const confirmWinner = flags.has("--confirm-winner");
const runConcurrency = runAll || flags.has("--concurrency") || confirmWinner;
const runAvailabilityLoad = flags.has("--availability-load");
const runEdges = runAll || flags.has("--edges");
const runOtpProd = runAll || flags.has("--otp-prod");
const runOtpDev = flags.has("--otp-dev");

let failures = 0;
let passes = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passes += 1;
  } else {
    failures += 1;
  }
  const suffix = detail === "" ? "" : ` (${detail})`;
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${name}${suffix}`);
  return ok;
}

function section(title) {
  console.log(`\n== ${title} ==`);
}

function note(message) {
  console.log(`  NOTE: ${message}`);
}

// ---------------------------------------------------------------------------
// HTTP and database helpers
// ---------------------------------------------------------------------------

async function api(path, { method = "GET", body, ip, token } = {}) {
  const headers = {};
  if (ip !== undefined) headers["X-Forwarded-For"] = ip;
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON error page; the raw text is kept for the failure detail.
  }
  return { status: response.status, json, text };
}

function requireDb() {
  if (SUPABASE_URL === "" || SERVICE_KEY === "") {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for the database checks",
    );
  }
}

async function db(path, { method = "GET", body, prefer } = {}) {
  requireDb();
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
  };
  if (prefer !== undefined) headers.Prefer = prefer;

  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`DB ${method} ${path} failed: ${response.status} ${text}`);
  }
  return text.length === 0 ? null : JSON.parse(text);
}

function encode(value) {
  return encodeURIComponent(value);
}

async function appointmentsAt(startsAt) {
  return db(
    `appointments?select=id,status,staff_id,starts_at,blocked_until,duration_minutes&starts_at=eq.${encode(startsAt)}`,
  );
}

async function deleteHoldRowsAt(startsAt) {
  // Only rows this API creates for a hold; seeded demo bookings are untouched.
  await db(`appointments?starts_at=eq.${encode(startsAt)}&status=in.(held,expired)`, {
    method: "DELETE",
  });
}

async function clearTestRateLimits() {
  await db(`rate_limit_events?bucket_key=like.${TEST_IP_PREFIX}*`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Shop-calendar helpers (Asia/Kolkata)
// ---------------------------------------------------------------------------

const shopDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const istClockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function shopToday() {
  return shopDateFormatter.format(new Date());
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function istClock(iso) {
  return istClockFormatter.format(new Date(iso));
}

function plusMinutes(iso, minutes) {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

function randomMobile() {
  return `98${String(Date.now() % 100_000_000).padStart(8, "0")}`;
}

function randomIp() {
  return `203.0.113.${1 + (Date.now() % 250)}`;
}

// ---------------------------------------------------------------------------
// Catalogue and availability helpers
// ---------------------------------------------------------------------------

let haircutId = "";
let barberId = "";

async function loadCatalogue() {
  const services = await api("/api/v1/services");
  if (services.status !== 200) {
    throw new Error(`GET /api/v1/services answered ${services.status}: ${services.text}`);
  }
  const haircut = services.json.data.services.find((service) => service.slug === "haircut");
  if (!haircut) {
    throw new Error("seed data has no 'haircut' service; run pnpm db:seed");
  }
  haircutId = haircut.id;

  const staff = await api("/api/v1/staff");
  if (staff.status !== 200) {
    throw new Error(`GET /api/v1/staff answered ${staff.status}: ${staff.text}`);
  }
  if (staff.json.data.staff.length === 0) {
    throw new Error("seed data has no bookable staff; run pnpm db:seed");
  }
  barberId = staff.json.data.staff[0].id;

  console.log(`Catalogue: haircut=${haircutId} barber=${barberId} (${staff.json.data.staff[0].displayName})`);
}

async function availability(date, staffId = barberId) {
  const query = new URLSearchParams({ service: haircutId, date });
  if (staffId !== undefined) query.set("staff", staffId);
  return api(`/api/v1/availability?${query.toString()}`);
}

async function slotsFor(date) {
  const response = await availability(date);
  if (response.status !== 200) {
    throw new Error(`availability ${date} answered ${response.status}: ${response.text}`);
  }
  return response.json.data.barbers[0]?.slots ?? [];
}

/** First non-Tuesday day in the next 20 days with at least four free slots. */
async function findWorkingDay() {
  for (let offset = 1; offset <= 20; offset += 1) {
    const date = addDays(shopToday(), offset);
    if (weekday(date) === 2) continue; // Tuesday weekly off
    const slots = await slotsFor(date);
    if (slots.length >= 4) return { date, slots };
  }
  throw new Error("no working day with free slots found in the next 20 days");
}

async function hold(startsAt, ip) {
  return api("/api/v1/holds", {
    method: "POST",
    ip,
    body: { serviceId: haircutId, startsAt, staffId: barberId },
  });
}

async function releaseHold(holdResponse) {
  const data = holdResponse.json?.data;
  if (!data?.id || !data?.manageToken) return;
  await api(`/api/v1/holds/${data.id}`, { method: "DELETE", token: data.manageToken });
}

// ---------------------------------------------------------------------------
// 1. The 50-request concurrency test
// ---------------------------------------------------------------------------

function reportTiming(label, milliseconds) {
  const sorted = milliseconds.sort((a, b) => a - b);
  const percentile = (p) => Math.round(sorted[Math.ceil(sorted.length * p) - 1]);
  console.log(`  ${label} (n=${sorted.length}): p50=${percentile(0.5)}ms p95=${percentile(0.95)}ms`);
}

async function availabilityLoadTest() {
  const { date, slots } = await findWorkingDay();
  const readings = await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      const start = performance.now();
      const result = await availability(date);
      const available = result.json?.data?.barbers[0]?.slots;
      return {
        elapsed: performance.now() - start,
        matches: result.status === 200 && JSON.stringify(available) === JSON.stringify(slots),
      };
    }),
  );
  reportTiming("Availability", readings.map((reading) => reading.elapsed));
  check(`all ${CONCURRENCY} availability reads match the baseline`, readings.every((r) => r.matches));
}

// Local fake notifications only. The confirmed fixture stays in the disposable DB.
async function confirmWinningHold(winner, startsAt) {
  const mobile = randomMobile();
  const ip = randomIp();
  const otp = await api("/api/v1/otp", { method: "POST", ip, body: { mobile } });
  if (otp.status !== 201 || !/^\d{6}$/.test(otp.json?.data?.devCode ?? "")) {
    throw new Error("Winner confirmation requires the local development notifier.");
  }
  const { id, manageToken } = winner.json.data;
  const booking = await api("/api/v1/bookings", {
    method: "POST",
    ip,
    body: {
      holdId: id,
      manageToken,
      mobile,
      otpCode: otp.json.data.devCode,
      consent: { bookingMessages: false, marketingMessages: false },
    },
  });
  check("the winning hold confirms", booking.status === 201, `status=${booking.status}`);
  const rows = await appointmentsAt(startsAt);
  check(
    "exactly one row, the confirmed winner, remains for the slot",
    rows.length === 1 && rows[0].id === id && rows[0].status === "confirmed",
  );
}

async function concurrencyTest() {
  section(`1. ${CONCURRENCY} simultaneous holds for one slot`);
  await clearTestRateLimits();

  const { date, slots } = await findWorkingDay();
  const startsAt = slots[0];
  await deleteHoldRowsAt(startsAt);

  console.log(`  slot: ${date} ${istClock(startsAt)} IST (${startsAt}), staff ${barberId}`);
  console.log(
    `  rate limiting: ${CONCURRENCY} distinct X-Forwarded-For values (${TEST_IP_PREFIX}1-${CONCURRENCY}) so the 10/hour bucket cannot mask the slot race`,
  );

  try {
    const before = await appointmentsAt(startsAt);
    check("slot starts with no appointment rows", before.length === 0, `rows=${before.length}`);

    const timings = [];
    const responses = await Promise.all(
      Array.from({ length: CONCURRENCY }, async (_, index) => {
        const start = performance.now();
        const result = await hold(startsAt, `${TEST_IP_PREFIX}${index + 1}`);
        timings.push(performance.now() - start);
        return result;
      }),
    );
    reportTiming("Hold requests", timings);

    const tally = new Map();
    const errorCodes = new Map();
    for (const response of responses) {
      const key = response.status >= 500 ? "5xx" : String(response.status);
      tally.set(key, (tally.get(key) ?? 0) + 1);
      if (response.status !== 201) {
        const code = response.json?.error?.code ?? "<no code>";
        errorCodes.set(code, (errorCodes.get(code) ?? 0) + 1);
      }
    }

    const tallyText = [...tally.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => `${key}=${count}`)
      .join(", ");
    const codeText = [...errorCodes.entries()].map(([code, count]) => `${code}=${count}`).join(", ");
    console.log(`  TALLY: ${tallyText}`);
    console.log(`  NON-201 ERROR CODES: ${codeText || "<none>"}`);

    check(
      `exactly one 201 (got ${tally.get("201") ?? 0})`,
      (tally.get("201") ?? 0) === 1,
    );
    check(
      `exactly ${CONCURRENCY - 1} x 409 (got ${tally.get("409") ?? 0})`,
      (tally.get("409") ?? 0) === CONCURRENCY - 1,
    );
    check(
      "every rejection is 409 SLOT_TAKEN",
      (errorCodes.get("SLOT_TAKEN") ?? 0) === CONCURRENCY - 1,
      codeText,
    );
    check("no 5xx responses", (tally.get("5xx") ?? 0) === 0);
    check("no 429 responses (rate limit isolated)", (tally.get("429") ?? 0) === 0);

    const rows = await appointmentsAt(startsAt);
    const active = rows.filter((row) =>
      ["held", "confirmed", "checked_in", "in_service"].includes(row.status),
    );
    check("exactly one appointment row for the slot in the database", rows.length === 1, `rows=${rows.length}`);
    check("exactly one active appointment for the slot", active.length === 1, `active=${active.length}`);
    check("the row is the held winner", active[0]?.status === "held", `status=${active[0]?.status ?? "<none>"}`);

    const winner = responses.find((response) => response.status === 201);
    if (winner && confirmWinner) {
      await confirmWinningHold(winner, startsAt);
    } else if (winner) {
      const released = await api(`/api/v1/holds/${winner.json.data.id}`, {
        method: "DELETE",
        token: winner.json.data.manageToken,
      });
      check(
        "the winning hold can be released",
        released.status === 200 && released.json?.data?.status === "expired",
        `status=${released.status}`,
      );
    }
  } finally {
    await deleteHoldRowsAt(startsAt);
    await clearTestRateLimits();
  }
}

// ---------------------------------------------------------------------------
// 2. Edge cases
// ---------------------------------------------------------------------------

async function breakTest(day) {
  section("2a. lunch break (two shifts with a gap)");
  const morning = day.slots.filter((iso) => istClock(iso) < "13:00");
  const afternoon = day.slots.filter((iso) => istClock(iso) >= "14:00");
  const lastMorning = morning[morning.length - 1];
  const firstAfternoon = afternoon[0];

  check(
    "the morning shift offers slots up to 12:15 only",
    istClock(lastMorning) === "12:15",
    `last morning slot=${istClock(lastMorning)}`,
  );
  check(
    "no slot starts inside the 13:00-14:00 lunch break",
    !day.slots.some((iso) => {
      const clock = istClock(iso);
      return clock >= "12:30" && clock < "14:00";
    }),
  );
  check(
    "the afternoon shift starts at 14:00",
    istClock(firstAfternoon) === "14:00",
    `first afternoon slot=${istClock(firstAfternoon)}`,
  );
}

async function tuesdayOffTest() {
  section("2b. Tuesday weekly off");
  let tuesday = "";
  for (let offset = 1; offset <= 10; offset += 1) {
    const date = addDays(shopToday(), offset);
    if (weekday(date) === 2) {
      tuesday = date;
      break;
    }
  }
  check("a Tuesday falls inside the book-ahead window", tuesday !== "");
  if (tuesday === "") return;

  const response = await availability(tuesday);
  check("availability for Tuesday answers 200", response.status === 200, `status=${response.status}`);
  const data = response.json?.data;
  check("Tuesday has no barber slots", (data?.barbers[0]?.slots.length ?? -1) === 0);
  check("Tuesday has no any-barber slots", (data?.anyBarber.length ?? -1) === 0);
}

async function closedHolidayTest() {
  section("2c. closed holiday");
  const day = await findWorkingDay();
  console.log(`  holiday fixture date: ${day.date}`);

  await db("holidays", {
    method: "POST",
    prefer: "return=minimal",
    body: { holiday_date: day.date, name: "Phase 3 acceptance test holiday", is_closed: true },
  });

  try {
    const response = await availability(day.date);
    check("availability with the holiday answers 200", response.status === 200, `status=${response.status}`);
    const data = response.json?.data;
    check("a closed holiday offers no barber slots", (data?.barbers[0]?.slots.length ?? -1) === 0);
    check("a closed holiday offers no any-barber slots", (data?.anyBarber.length ?? -1) === 0);
  } finally {
    await db(`holidays?holiday_date=eq.${day.date}`, { method: "DELETE" });
  }

  const after = await availability(day.date);
  check(
    "slots come back once the holiday row is removed",
    (after.json?.data?.barbers[0]?.slots.length ?? 0) > 0,
    `slots=${after.json?.data?.barbers[0]?.slots.length}`,
  );
}

async function bufferTest() {
  section("2d. clean-up buffer");
  const day = await findWorkingDay();
  const startsAt = day.slots.find((iso) => {
    const clock = istClock(iso);
    return clock >= "09:00" && clock <= "11:00";
  });
  const t30 = plusMinutes(startsAt, 30);
  const t45 = plusMinutes(startsAt, 45);

  console.log(`  hold at ${istClock(startsAt)}; buffer check at ${istClock(t30)} and ${istClock(t45)}`);

  for (const starts of [startsAt, t30, t45]) {
    await deleteHoldRowsAt(starts);
  }

  const first = await hold(startsAt, "198.51.100.101");
  check("a hold at T answers 201", first.status === 201, `status=${first.status}`);

  try {
    if (first.status === 201) {
      const expectedBlockedUntil = plusMinutes(startsAt, 35); // 30 min service + 5 min buffer
      check(
        "blocked_until = start + 30 min service + 5 min buffer",
        Date.parse(first.json.data.blockedUntil) === Date.parse(expectedBlockedUntil),
        `blocked_until=${first.json.data.blockedUntil}`,
      );
    }

    const after = await availability(day.date);
    const freeSlots = after.json?.data?.barbers[0]?.slots ?? [];
    check(
      "the slot overlapping only the buffer (T+30) is not offered",
      !freeSlots.includes(t30),
      `T+30=${istClock(t30)}`,
    );
    check("the next grid slot (T+45) is still offered", freeSlots.includes(t45), `T+45=${istClock(t45)}`);

    const conflict = await hold(t30, "198.51.100.102");
    check(
      "POST hold at T+30 answers 409 SLOT_TAKEN",
      conflict.status === 409 && conflict.json?.error?.code === "SLOT_TAKEN",
      `status=${conflict.status} code=${conflict.json?.error?.code}`,
    );

    const adjacent = await hold(t45, "198.51.100.103");
    check("POST hold at T+45 answers 201", adjacent.status === 201, `status=${adjacent.status}`);
    await releaseHold(adjacent);
  } finally {
    await releaseHold(first);
    for (const starts of [startsAt, t30, t45]) {
      await deleteHoldRowsAt(starts);
    }
  }
}

async function closingTimeTest(day) {
  section("2e. closing time");
  const last = day.slots[day.slots.length - 1];

  check(
    "the last slot starts at 17:15 (17:15 + 35 min ends 17:50, before the 18:00 close)",
    istClock(last) === "17:15",
    `last slot=${istClock(last)}`,
  );
  check(
    "17:30 is not offered (it would end after closing)",
    !day.slots.some((iso) => istClock(iso) === "17:30"),
  );

  const lastStart = Date.parse(last);
  const blocked = 35 * 60_000;
  const closesAt = Date.parse(`${day.date}T18:00:00+05:30`);
  check(
    "the last offered slot plus service and buffer ends at or before 18:00",
    lastStart + blocked <= closesAt,
    `ends ${istClock(new Date(lastStart + blocked).toISOString())}`,
  );
  check(
    "one step later would cross closing",
    lastStart + 15 * 60_000 + blocked > closesAt,
    `17:30 would end ${istClock(new Date(lastStart + 15 * 60_000 + blocked).toISOString())}`,
  );
}

async function edgeTests() {
  const day = await findWorkingDay();
  console.log(`  working day: ${day.date}, slots ${day.slots.length}`);
  await breakTest(day);
  await tuesdayOffTest();
  await closedHolidayTest();
  await bufferTest();
  await closingTimeTest(day);
}

// ---------------------------------------------------------------------------
// 3. OTP environment rule
// ---------------------------------------------------------------------------

/**
 * The server log as text. PowerShell 5.1 redirection (`*> file`) writes
 * UTF-16LE, so decode by BOM instead of assuming UTF-8.
 */
async function readLog() {
  const buffer = await readFile(SERVER_LOG);

  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  return buffer.toString("utf8");
}

async function waitForLog(pattern, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let content = "";
  do {
    try {
      content = await readLog();
    } catch {
      content = "";
    }
    const match = pattern.exec(content);
    if (match) return { found: true, content, match };
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  return { found: false, content, match: null };
}

async function otpProdTest() {
  section("3a. OTP in production (no code in the response or the log)");
  const mobile = randomMobile();
  const response = await api("/api/v1/otp", {
    method: "POST",
    ip: randomIp(),
    body: { mobile },
  });

  check("unconfigured production OTP fails closed",
    response.status === 503 && response.json?.error?.code === "BOOKING_UNAVAILABLE",
    `status=${response.status}`);
  check("the response has no devCode field", response.json?.data?.devCode === undefined);
  check(
    "the response contains no 6-digit code",
    !/"?\b\d{6}\b"?/.test(response.text),
  );

  if (SERVER_LOG === "") {
    note("SERVER_LOG not set; skipped the production log check");
  } else {
    const logged = await waitForLog(/\[fake-notifier\].*OTP/i, 3000);
    check("the production log has no fake-notifier OTP line", !logged.found);
  }
}

async function otpDevTest() {
  section("3b. OTP in development (code returned only to the demo client)");
  const mobile = randomMobile();
  const response = await api("/api/v1/otp", {
    method: "POST",
    ip: randomIp(),
    body: { mobile },
  });

  check("POST /api/v1/otp answers 201", response.status === 201, `status=${response.status}`);
  const devCode = response.json?.data?.devCode;
  check("the response includes a 6-digit devCode", /^\d{6}$/.test(devCode ?? ""));

  if (SERVER_LOG === "") {
    note("SERVER_LOG not set; skipped the development log check");
    return;
  }
  if (!/^\d{6}$/.test(devCode ?? "")) return;

  const logged = await waitForLog(/\[fake-notifier\] OTP for \*+\d{4}\s*$/m);
  check("the fake notifier logs only a masked number", logged.found);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const rehearsalPort = confirmWinner ? 3200 : 3100;
  if ((runAvailabilityLoad || confirmWinner) &&
      (BASE !== `http://127.0.0.1:${rehearsalPort}` || SUPABASE_URL !== "http://127.0.0.1:55321")) {
    throw new Error("The load rehearsal requires the isolated local Phase 8 stack.");
  }
  console.log(`Phase 3 acceptance checks against ${BASE}`);

  const health = await api("/api/health");
  if (health.status !== 200) {
    throw new Error(`the server at ${BASE} is not answering /api/health (${health.status})`);
  }

  await loadCatalogue();

  if (runAvailabilityLoad) await availabilityLoadTest();
  if (runConcurrency) await concurrencyTest();
  if (runEdges) await edgeTests();
  if (runOtpProd) await otpProdTest();
  if (runOtpDev) await otpDevTest();
}

try {
  await main();
} catch (error) {
  failures += 1;
  console.error(`\nFAIL: ${error instanceof Error ? error.message : String(error)}`);
}

console.log(`\nRESULT: ${passes} passed, ${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
