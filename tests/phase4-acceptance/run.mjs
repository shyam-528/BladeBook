#!/usr/bin/env node
/**
 * Phase 4 acceptance checks against a real local stack
 * (Supabase PostgreSQL + the Next.js server), no mocks.
 *
 * What it verifies (docs/PHASES.md Phase 4, docs/SPEC.md §2 rule 6, §6, §8, §12):
 *   1. Forged webhooks: a valid-looking body with a wrong, tampered or missing
 *      signature is rejected (401) and writes NOTHING to webhook_events,
 *      payments or refunds (before/after counts).
 *   2. Duplicate webhooks: the same signed event delivered twice settles once,
 *      confirms the appointment once and enqueues one A12 outbox row; the
 *      second delivery is a 200 no-op. A second event type for the same
 *      payment is also a no-op.
 *   3. Late webhooks: a captured payment whose hold expired is never
 *      confirmed; it is refunded once (one refund row, no double refund on
 *      replay) and the provider's refund webhook completes it.
 *   4. No booking is marked paid from the browser: callback-check and the
 *      payment reads never change the stored payment status, plus a static
 *      audit that no browser-reachable API route imports a payment writer.
 *   5. Refunds and receipts: cancelling a paid booking inside the free window
 *      creates one refund; the receipt endpoint answers the owner and
 *      401/404 for others; the reconciliation route rejects a missing or
 *      wrong job secret.
 *
 * ---------------------------------------------------------------------------
 * HOW TO RUN (PowerShell, from the repository root)
 * ---------------------------------------------------------------------------
 *   pnpm db:start
 *   pnpm db:reset
 *   pnpm db:seed
 *   pnpm build
 *
 *   # Environment for the server and this script (`pnpm exec supabase status -o env`
 *   # prints API_URL, ANON_KEY and SERVICE_ROLE_KEY; the app expects these names):
 *   $env:NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321"
 *   $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = "<local anon key>"
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<local service_role key>"
 *   $env:SESSION_SECRET = "<32+ random characters>"
 *   $env:JOB_RUNNER_SECRET = "<test job runner secret>"
 *
 *   # Production build, served with NODE_ENV=development so the documented
 *   # fake payment provider is selected (no Razorpay keys exist here). Next
 *   # warns about the non-standard NODE_ENV; the fake is only available in
 *   # development/test by design (lib/integrations/payments/index.ts).
 *   $env:NODE_ENV = "development"
 *   $env:PORT = "3100"
 *   pnpm start *> C:\path\to\prod-server.log
 *
 *   $env:BASE_URL = "http://localhost:3100"
 *   node tests/phase4-acceptance/run.mjs
 *
 * Notes:
 *   - No X-Forwarded-For header is sent, so the per-IP rate limits do not
 *     apply to this run (lib/server/rate-limit.ts: no usable IP, no limit).
 *   - The webhook signature uses the documented development-only fake secret
 *     (FAKE_WEBHOOK_SECRET in lib/integrations/payments/fake.ts), overridable
 *     with FAKE_WEBHOOK_SECRET.
 *   - Fixtures written directly to the database (service role): the hold is
 *     pointed at a seeded customer and `prepay_required` is switched on so the
 *     real payment API creates a link; everything else goes through the real
 *     HTTP APIs. The script restores the setting and deletes its rows.
 *   - Exit code 0 only when every check passes.
 */

import { createHmac } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const BASE = (process.env.BASE_URL ?? "http://localhost:3100").replace(/\/+$/, "");
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const JOB_SECRET = process.env.JOB_RUNNER_SECRET ?? "";
const WEBHOOK_SECRET = process.env.FAKE_WEBHOOK_SECRET ?? "bladebook-fake-webhook-secret";

const TIME_ZONE = "Asia/Kolkata";
const TEST_TAG = "p4acc";
const SEEDED_CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";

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

async function api(pathname, { method = "GET", body, token } = {}) {
  const headers = {};
  if (token !== undefined) headers["X-Manage-Token"] = token;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${BASE}${pathname}`, {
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

async function db(pathname, { method = "GET", body, prefer } = {}) {
  requireDb();
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
  };
  if (prefer !== undefined) headers.Prefer = prefer;

  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`DB ${method} ${pathname} failed: ${response.status} ${text}`);
  }
  return text.length === 0 ? null : JSON.parse(text);
}

async function rows(table, select, query = "") {
  return db(`${table}?select=${select}${query === "" ? "" : `&${query}`}`);
}

async function count(table, query = "") {
  return (await rows(table, "id", query)).length;
}

function encode(value) {
  return encodeURIComponent(value);
}

// ---------------------------------------------------------------------------
// Webhook signing and delivery (HMAC-SHA256 hex over the exact raw body)
// ---------------------------------------------------------------------------

function sign(rawBody, secret = WEBHOOK_SECRET) {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

async function postWebhook(rawBody, { eventId, signature } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (eventId !== undefined) headers["x-razorpay-event-id"] = eventId;
  if (signature !== null) headers["x-razorpay-signature"] = signature ?? sign(rawBody);

  const response = await fetch(`${BASE}/api/v1/webhooks/razorpay`, {
    method: "POST",
    headers,
    body: rawBody,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // keep the raw text
  }
  return { status: response.status, json, text };
}

function paymentEntity({ providerPaymentId, linkId, amountPaise, appointmentId, captured }) {
  return {
    id: providerPaymentId,
    entity: "payment",
    amount: amountPaise,
    currency: "INR",
    status: captured === false ? "failed" : "captured",
    captured: captured !== false,
    order_id: null,
    payment_link_id: linkId,
    notes: { appointment_id: appointmentId },
  };
}

function capturedEvent({ event = "payment.captured", ...fields }) {
  return JSON.stringify({
    entity: "event",
    event,
    payload: {
      payment: { entity: paymentEntity(fields) },
      payment_link: { entity: { id: fields.linkId, entity: "payment_link" } },
    },
    created_at: 1700000000,
  });
}

function refundProcessedEvent({ providerRefundId, providerPaymentId, amountPaise }) {
  return JSON.stringify({
    entity: "event",
    event: "refund.processed",
    payload: {
      refund: {
        entity: {
          id: providerRefundId,
          entity: "refund",
          payment_id: providerPaymentId,
          amount: amountPaise,
          currency: "INR",
          status: "processed",
        },
      },
      payment: {
        entity: {
          id: providerPaymentId,
          entity: "payment",
          amount: amountPaise,
          amount_refunded: amountPaise,
          captured: true,
          status: "refunded",
        },
      },
    },
    created_at: 1700000001,
  });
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

// ---------------------------------------------------------------------------
// Catalogue, availability and fixture helpers
// ---------------------------------------------------------------------------

let haircutId = "";
let barberId = "";
let workingDay = "";

const createdAppointmentIds = [];
const createdPaymentIds = [];
const usedSlots = new Set();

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
}

async function slotsFor(date) {
  const query = new URLSearchParams({ service: haircutId, date, staff: barberId });
  const response = await api(`/api/v1/availability?${query.toString()}`);
  if (response.status !== 200) {
    throw new Error(`availability ${date} answered ${response.status}: ${response.text}`);
  }
  return response.json.data.barbers[0]?.slots ?? [];
}

async function findWorkingDay() {
  for (let offset = 1; offset <= 20; offset += 1) {
    const date = addDays(shopToday(), offset);
    if (weekday(date) === 2) continue; // Tuesday weekly off
    const slots = await slotsFor(date);
    if (slots.length >= 4) return { date, slots };
  }
  throw new Error("no working day with free slots found in the next 20 days");
}

/** First bookable slot this run has not used yet (availability is re-read). */
async function nextFreeSlot() {
  const slots = await slotsFor(workingDay);
  const slot = slots.find((iso) => !usedSlots.has(iso));
  if (slot === undefined) {
    throw new Error(`no free slot left on ${workingDay}`);
  }
  usedSlots.add(slot);
  return slot;
}

/**
 * Creates a real held appointment and a real payment row through the HTTP
 * APIs. Two fixtures are written with the service role first: the hold is
 * pointed at a seeded customer with a usable mobile, and `prepay_required` is
 * on so the payment decision asks for money (default is pay at shop).
 */
async function createHeldPayment(label) {
  const startsAt = await nextFreeSlot();
  const held = await api("/api/v1/holds", {
    method: "POST",
    body: { serviceId: haircutId, startsAt, staffId: barberId },
  });

  if (held.status !== 201) {
    throw new Error(`hold at ${startsAt} answered ${held.status}: ${held.text}`);
  }

  const appointmentId = held.json.data.id;
  const manageToken = held.json.data.manageToken;
  createdAppointmentIds.push(appointmentId);

  await db(`appointments?id=eq.${appointmentId}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { customer_id: SEEDED_CUSTOMER_ID },
  });

  const initiated = await api("/api/v1/payments", {
    method: "POST",
    token: manageToken,
    body: { appointmentId },
  });

  if (initiated.status !== 201 && initiated.status !== 200) {
    throw new Error(`payment for ${label} answered ${initiated.status}: ${initiated.text}`);
  }

  const paymentRows = await rows(
    "payments",
    "id,status,provider_link_id,provider_link_url,amount_paise,provider_payment_id,captured_at",
    `appointment_id=eq.${appointmentId}`,
  );

  const payment = paymentRows[0];
  if (!payment) {
    throw new Error(`no payment row stored for ${label}`);
  }
  createdPaymentIds.push(payment.id);

  console.log(
    `  ${label}: appointment ${appointmentId} at ${startsAt}, payment ${payment.id} ` +
      `${payment.status} ${payment.amount_paise} paise, link ${payment.provider_link_id}`,
  );

  return {
    appointmentId,
    manageToken,
    startsAt,
    paymentId: payment.id,
    linkId: payment.provider_link_id,
    amountPaise: payment.amount_paise,
  };
}

async function appointment(id) {
  const result = await rows("appointments", "id,status,hold_expires_at,customer_id", `id=eq.${id}`);
  return result[0] ?? null;
}

async function paymentRow(id) {
  const result = await rows(
    "payments",
    "id,status,provider_payment_id,captured_at,amount_paise",
    `id=eq.${id}`,
  );
  return result[0] ?? null;
}

async function refundRows(paymentId) {
  return rows(
    "refunds",
    "id,status,amount_paise,idempotency_key,provider_refund_id",
    `payment_id=eq.${paymentId}&order=created_at.asc`,
  );
}

async function outboxRows(appointmentId, rule) {
  return rows(
    "notification_outbox",
    "id,dedupe_key,status,payload",
    `appointment_id=eq.${appointmentId}&dedupe_key=like.${rule}:*`,
  );
}

// ---------------------------------------------------------------------------
// 1. Forged webhook: rejected before anything is written
// ---------------------------------------------------------------------------

async function forgedWebhookTest(fixture) {
  section("1. forged webhook (wrong, tampered and missing signature)");

  const body = capturedEvent({
    providerPaymentId: `${TEST_TAG}_forged_pay`,
    linkId: fixture.linkId,
    amountPaise: fixture.amountPaise,
    appointmentId: fixture.appointmentId,
  });
  const before = {
    webhookEvents: await count("webhook_events"),
    payments: await count("payments"),
    refunds: await count("refunds"),
  };

  const wrongSecret = await postWebhook(body, {
    eventId: `${TEST_TAG}_evt_forged_wrong_secret`,
    signature: sign(body, "not-the-webhook-secret"),
  });
  check(
    "a body signed with the wrong secret answers 401",
    wrongSecret.status === 401 && wrongSecret.json?.error?.code === "INVALID_SIGNATURE",
    `status=${wrongSecret.status} code=${wrongSecret.json?.error?.code}`,
  );

  const tampered = await postWebhook(body.replace("captured", "captured "), {
    eventId: `${TEST_TAG}_evt_forged_tampered`,
    signature: sign(body),
  });
  check(
    "a valid signature over a different body answers 401",
    tampered.status === 401,
    `status=${tampered.status}`,
  );

  const missing = await postWebhook(body, {
    eventId: `${TEST_TAG}_evt_forged_missing`,
    signature: null,
  });
  check("a missing signature answers 401", missing.status === 401, `status=${missing.status}`);

  const malformed = await postWebhook("{not json", {
    eventId: `${TEST_TAG}_evt_forged_malformed`,
  });
  check(
    "a correctly signed but invalid JSON body answers 400",
    malformed.status === 400 && malformed.json?.error?.code === "VALIDATION_ERROR",
    `status=${malformed.status}`,
  );

  const after = {
    webhookEvents: await count("webhook_events"),
    payments: await count("payments"),
    refunds: await count("refunds"),
  };
  console.log(
    `  COUNTS before/after: webhook_events ${before.webhookEvents}/${after.webhookEvents}, ` +
      `payments ${before.payments}/${after.payments}, refunds ${before.refunds}/${after.refunds}`,
  );
  check(
    "no webhook_events row was written by a rejected delivery",
    after.webhookEvents === before.webhookEvents,
  );
  check("no payments row was written", after.payments === before.payments);
  check("no refunds row was written", after.refunds === before.refunds);

  const storedPayment = await paymentRow(fixture.paymentId);
  check(
    "the payment is still in its creation state",
    storedPayment.status === "created" && storedPayment.captured_at === null &&
      storedPayment.provider_payment_id === null,
    `status=${storedPayment.status}`,
  );
}

// ---------------------------------------------------------------------------
// 2. Duplicate webhook: settle once, confirm once, one A12 outbox row
// ---------------------------------------------------------------------------

async function duplicateWebhookTest() {
  section("2. duplicate webhook (same signed event twice)");
  const fixture = await createHeldPayment("duplicate fixture");
  await forgedWebhookTest(fixture);

  const raw = capturedEvent({
    providerPaymentId: `${TEST_TAG}_pay_dup`,
    linkId: fixture.linkId,
    amountPaise: fixture.amountPaise,
    appointmentId: fixture.appointmentId,
  });
  const eventId = `${TEST_TAG}_evt_dup_captured`;

  const first = await postWebhook(raw, { eventId });
  check(
    "first delivery answers 200 processed",
    first.status === 200 && first.json?.data?.status === "processed",
    `status=${first.status} outcome=${first.json?.data?.status}`,
  );

  const second = await postWebhook(raw, { eventId });
  check(
    "second delivery answers 200 duplicate (no-op)",
    second.status === 200 && second.json?.data?.status === "duplicate",
    `status=${second.status} outcome=${second.json?.data?.status}`,
  );

  const storedPayment = await paymentRow(fixture.paymentId);
  const storedAppointment = await appointment(fixture.appointmentId);
  const refunds = await refundRows(fixture.paymentId);
  const a12 = await outboxRows(fixture.appointmentId, "a12_payment_receipt");
  const events = await rows("webhook_events", "id,status", `event_id=eq.${eventId}`);

  check(
    "exactly one settlement: one payment row, captured once",
    storedPayment.status === "captured" && storedPayment.captured_at !== null,
    `status=${storedPayment.status}`,
  );
  check(
    "the provider payment id was stored once",
    storedPayment.provider_payment_id === `${TEST_TAG}_pay_dup`,
    `provider_payment_id=${storedPayment.provider_payment_id}`,
  );
  check("the appointment is confirmed", storedAppointment.status === "confirmed",
    `status=${storedAppointment.status}`);
  check("no refund was created", refunds.length === 0, `refunds=${refunds.length}`);
  check("exactly one A12 outbox row", a12.length === 1, `rows=${a12.length}`);
  check(
    "exactly one webhook_events row for the event id, processed",
    events.length === 1 && events[0].status === "processed",
    `rows=${events.length} status=${events[0]?.status}`,
  );

  // A second event type for the same payment (Razorpay sends both
  // payment.captured and payment_link.paid) must not settle or enqueue again.
  const secondTypeRaw = capturedEvent({
    event: "payment_link.paid",
    providerPaymentId: `${TEST_TAG}_pay_dup`,
    linkId: fixture.linkId,
    amountPaise: fixture.amountPaise,
    appointmentId: fixture.appointmentId,
  });
  const secondType = await postWebhook(secondTypeRaw, { eventId: `${TEST_TAG}_evt_dup_link_paid` });
  const a12After = await outboxRows(fixture.appointmentId, "a12_payment_receipt");
  const refundsAfter = await refundRows(fixture.paymentId);

  check(
    "payment_link.paid for the same payment answers 200",
    secondType.status === 200,
    `status=${secondType.status} outcome=${secondType.json?.data?.status}`,
  );
  check("still exactly one A12 outbox row", a12After.length === 1, `rows=${a12After.length}`);
  check("still no refund", refundsAfter.length === 0, `refunds=${refundsAfter.length}`);

  return fixture;
}

// ---------------------------------------------------------------------------
// 3. Late webhook: no confirmation, one refund, no double refund
// ---------------------------------------------------------------------------

async function lateWebhookTest() {
  section("3. late webhook (hold expired before the capture arrived)");
  const fixture = await createHeldPayment("late fixture");

  const released = await api(`/api/v1/holds/${fixture.appointmentId}`, {
    method: "DELETE",
    token: fixture.manageToken,
  });
  check(
    "the hold is released (expired) before the capture",
    released.status === 200,
    `status=${released.status}`,
  );

  const providerPaymentId = `${TEST_TAG}_pay_late`;
  const raw = capturedEvent({
    providerPaymentId,
    linkId: fixture.linkId,
    amountPaise: fixture.amountPaise,
    appointmentId: fixture.appointmentId,
  });
  const eventId = `${TEST_TAG}_evt_late_captured`;

  const late = await postWebhook(raw, { eventId });
  const storedAppointment = await appointment(fixture.appointmentId);
  const storedPayment = await paymentRow(fixture.paymentId);
  const refunds = await refundRows(fixture.paymentId);

  console.log(
    `  late delivery: status=${late.status} outcome=${late.json?.data?.status ?? late.json?.error?.code}`,
  );
  check(
    "the appointment is NOT confirmed",
    storedAppointment.status !== "confirmed",
    `status=${storedAppointment.status}`,
  );
  check(
    "exactly one refund row is stored",
    refunds.length === 1,
    `refunds=${refunds.length} status=${refunds[0]?.status}`,
  );
  check(
    "the refund covers the captured amount",
    refunds[0]?.amount_paise === fixture.amountPaise,
    `amount=${refunds[0]?.amount_paise}`,
  );
  check(
    "the refund intent is durable (pending) before the provider answers",
    refunds[0]?.status === "pending",
    `status=${refunds[0]?.status}`,
  );
  note(
    "the fake provider never saw this payment (it was created by the webhook only), " +
      "so its refund call fails and the intent stays pending - the provider's " +
      "refund.processed webhook completes it below",
  );

  const replay = await postWebhook(raw, { eventId });
  const refundsAfterReplay = await refundRows(fixture.paymentId);
  check(
    "a retry of the same event does not create a second refund",
    refundsAfterReplay.length === 1,
    `refunds=${refundsAfterReplay.length} replayStatus=${replay.status}`,
  );

  const replayNewId = await postWebhook(raw, { eventId: `${TEST_TAG}_evt_late_captured_retry` });
  const refundsAfterSecond = await refundRows(fixture.paymentId);
  check(
    "a second event id for the same capture still does not double-refund",
    refundsAfterSecond.length === 1,
    `refunds=${refundsAfterSecond.length} status=${replayNewId.status}`,
  );

  const refundEvent = refundProcessedEvent({
    providerRefundId: `${TEST_TAG}_rfnd_late`,
    providerPaymentId,
    amountPaise: fixture.amountPaise,
  });
  const refundEventId = `${TEST_TAG}_evt_late_refund_processed`;
  const processed = await postWebhook(refundEvent, { eventId: refundEventId });
  const refundsProcessed = await refundRows(fixture.paymentId);
  const paymentAfter = await paymentRow(fixture.paymentId);
  const a13 = await outboxRows(fixture.appointmentId, "a13_refund");

  check(
    "the provider's refund.processed webhook is accepted",
    processed.status === 200,
    `status=${processed.status}`,
  );
  check(
    "the same single refund row is now processed",
    refundsProcessed.length === 1 && refundsProcessed[0].status === "processed",
    `refunds=${refundsProcessed.length} status=${refundsProcessed[0]?.status}`,
  );
  check(
    "the payment is marked refunded",
    paymentAfter.status === "refunded",
    `status=${paymentAfter.status}`,
  );
  check("exactly one A13 outbox row", a13.length === 1, `rows=${a13.length}`);

  const refundReplay = await postWebhook(refundEvent, { eventId: refundEventId });
  const refundReplayNewId = await postWebhook(refundEvent, {
    eventId: `${TEST_TAG}_evt_late_refund_processed_retry`,
  });
  const refundsFinal = await refundRows(fixture.paymentId);
  const a13Final = await outboxRows(fixture.appointmentId, "a13_refund");
  check(
    "replaying the refund webhook is a no-op (200 duplicate)",
    refundReplay.status === 200 && refundReplay.json?.data?.status === "duplicate",
    `status=${refundReplay.status} outcome=${refundReplay.json?.data?.status}`,
  );
  check(
    "a refund webhook with a new event id still refunds nothing twice",
    refundReplayNewId.status === 200 && refundsFinal.length === 1 && a13Final.length === 1,
    `status=${refundReplayNewId.status} refunds=${refundsFinal.length} a13=${a13Final.length}`,
  );
  check(
    "the appointment stayed unconfirmed through every replay",
    (await appointment(fixture.appointmentId)).status !== "confirmed",
  );

  return fixture;
}

// ---------------------------------------------------------------------------
// 4. No booking marked paid from the browser
// ---------------------------------------------------------------------------

const FORBIDDEN_ROUTE_IMPORTS = [
  "settlePaymentSuccess",
  "transitionPaymentStatus",
  "updateRefundStatus",
  "insertRefund",
];

const FORBIDDEN_ROUTE_WRITES = [
  /\.from\(\s*["']payments["']\s*\)[\s\S]{0,240}?\.(insert|update|upsert|delete)\(/,
  /\.from\(\s*["']refunds["']\s*\)[\s\S]{0,240}?\.(insert|update|upsert|delete)\(/,
];

async function listRouteFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listRouteFiles(full)));
    } else if (entry.name === "route.ts") {
      files.push(full);
    }
  }

  return files;
}

async function staticRouteAudit() {
  section("4a. static audit: no browser-reachable API route writes payment state");
  const apiRoot = path.join(process.cwd(), "apps", "web", "app", "api");
  const files = await listRouteFiles(apiRoot);
  const webhookRoute = path.join("v1", "webhooks", "razorpay", "route.ts");
  const offenders = [];

  for (const file of files) {
    const relative = path.relative(apiRoot, file);
    const text = await readFile(file, "utf8");

    // The webhook route is the one allowed writer (it never writes directly:
    // it calls the signature-verified handler).
    if (relative === webhookRoute) continue;

    for (const symbol of FORBIDDEN_ROUTE_IMPORTS) {
      if (new RegExp(`\\b${symbol}\\b`).test(text)) {
        offenders.push(`${relative}: imports/uses ${symbol}`);
      }
    }
    for (const pattern of FORBIDDEN_ROUTE_WRITES) {
      if (pattern.test(text)) {
        offenders.push(`${relative}: writes payments/refunds directly`);
      }
    }
  }

  console.log(`  scanned ${files.length} route.ts files under apps/web/app/api`);
  check(
    "only the webhook route touches payment settlement",
    offenders.length === 0,
    offenders.join("; "),
  );

  const webhookSource = await readFile(path.join(apiRoot, webhookRoute), "utf8");
  check(
    "the webhook route itself delegates to the verified handler",
    webhookSource.includes("handleRazorpayWebhook") && !webhookSource.includes("transitionPaymentStatus"),
  );
}

async function callbackCheckTest() {
  section("4b. callback-check never marks the payment paid");
  const fixture = await createHeldPayment("callback fixture");
  const before = await paymentRow(fixture.paymentId);

  const callback = await api(`/api/v1/payments/${fixture.paymentId}/callback-check`, {
    method: "POST",
    token: fixture.manageToken,
  });
  const read = await api(`/api/v1/payments/${fixture.paymentId}`, {
    token: fixture.manageToken,
  });
  const again = await api("/api/v1/payments", {
    method: "POST",
    token: fixture.manageToken,
    body: { appointmentId: fixture.appointmentId },
  });
  const after = await paymentRow(fixture.paymentId);
  const storedAppointment = await appointment(fixture.appointmentId);
  const refunds = await refundRows(fixture.paymentId);

  check(
    "callback-check answers 200 with the provider view",
    callback.status === 200,
    `status=${callback.status} providerStatus=${callback.json?.data?.providerStatus}`,
  );
  check(
    "callback-check always says confirmed: false",
    callback.json?.data?.confirmed === false,
  );
  check(
    "the stored payment status is unchanged (created)",
    before.status === "created" && after.status === "created" && after.captured_at === null,
    `before=${before.status} after=${after.status}`,
  );
  check(
    "the read endpoint returns the same stored status",
    read.status === 200 && read.json?.data?.status === "created",
    `status=${read.json?.data?.status}`,
  );
  check(
    "starting the payment again is idempotent (200, created false)",
    again.status === 200 && again.json?.data?.created === false,
    `status=${again.status} created=${again.json?.data?.created}`,
  );
  check(
    "the appointment is still held",
    storedAppointment.status === "held",
    `status=${storedAppointment.status}`,
  );
  check("no refund was created", refunds.length === 0);

  note(
    "the provider-paid case is covered by the unit tests (payments.test.ts): the " +
      "fake link is marked paid in-process and checkPaymentCallback still writes nothing; " +
      "the out-of-process fake cannot be marked paid from this script",
  );
}

// ---------------------------------------------------------------------------
// 5. Refunds and receipts
// ---------------------------------------------------------------------------

async function refundAndReceiptTest(paidFixture) {
  section("5. refunds and receipts");

  const ownerReceipt = await api(`/api/v1/payments/${paidFixture.paymentId}/receipt`, {
    token: paidFixture.manageToken,
  });
  const htmlReceipt = await api(`/api/v1/payments/${paidFixture.paymentId}/receipt?format=html`, {
    token: paidFixture.manageToken,
  });
  const anonymous = await api(`/api/v1/payments/${paidFixture.paymentId}/receipt`);
  const otherBooking = await api(`/api/v1/payments/${paidFixture.paymentId}/receipt`, {
    token: "00000000-0000-4000-8000-000000000000",
  });
  const unknownPayment = await api(
    `/api/v1/payments/00000000-0000-4000-8000-000000000000/receipt`,
    { token: paidFixture.manageToken },
  );

  check("the owner gets the receipt (200 JSON)", ownerReceipt.status === 200,
    `status=${ownerReceipt.status}`);
  check(
    "the receipt is a payment receipt with a number and totals",
    ownerReceipt.json?.data?.kind === "payment_receipt" &&
      typeof ownerReceipt.json?.data?.receiptNumber === "string" &&
      ownerReceipt.json?.data?.gstInvoice === false &&
      ownerReceipt.json?.data?.totals?.paidPaise === paidFixture.amountPaise,
    `number=${ownerReceipt.json?.data?.receiptNumber} paid=${ownerReceipt.json?.data?.totals?.paidPaise}`,
  );
  check(
    "the printable HTML receipt is served",
    htmlReceipt.status === 200 && htmlReceipt.text.includes(ownerReceipt.json?.data?.receiptNumber),
    `status=${htmlReceipt.status}`,
  );
  check("no token answers 401", anonymous.status === 401, `status=${anonymous.status}`);
  check(
    "another booking's token answers 404",
    otherBooking.status === 404,
    `status=${otherBooking.status}`,
  );
  check(
    "an unknown payment answers 404",
    unknownPayment.status === 404,
    `status=${unknownPayment.status}`,
  );

  // Cancel the paid booking inside the free window: one refund, no second.
  const cancel = await api(`/api/v1/bookings/${paidFixture.appointmentId}/cancel`, {
    method: "POST",
    token: paidFixture.manageToken,
    body: {},
  });
  const refunds = await refundRows(paidFixture.paymentId);
  const repeated = await api(`/api/v1/bookings/${paidFixture.appointmentId}/cancel`, {
    method: "POST",
    token: paidFixture.manageToken,
    body: {},
  });
  const refundsAgain = await refundRows(paidFixture.paymentId);

  check(
    "cancelling the paid booking answers 200",
    cancel.status === 200,
    `status=${cancel.status} refund=${cancel.json?.data?.refund?.status}`,
  );
  check(
    "exactly one refund row (pending or processed) exists",
    refunds.length === 1 &&
      ["pending", "processed"].includes(refunds[0].status),
    `rows=${refunds.length} status=${refunds[0]?.status}`,
  );
  check(
    "the refund's idempotency key is the payment's refund key",
    refunds[0]?.idempotency_key === `refund:${paidFixture.paymentId}`,
    `key=${refunds[0]?.idempotency_key}`,
  );
  check(
    "cancelling again succeeds without a second refund",
    repeated.status === 200 && refundsAgain.length === 1,
    `status=${repeated.status} refunds=${refundsAgain.length}`,
  );
}

async function reconciliationTest() {
  section("6. reconciliation job secret");

  const body = { day: shopToday(), refresh: true };
  const none = await api("/api/v1/jobs/reconcile-payments", { method: "POST", body });
  const wrongResponse = await fetch(`${BASE}/api/v1/jobs/reconcile-payments`, {
    method: "POST",
    headers: {
      Authorization: "Bearer definitely-not-the-secret",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  check("a missing job secret answers 401", none.status === 401, `status=${none.status}`);
  check("a wrong job secret answers 401", wrongResponse.status === 401,
    `status=${wrongResponse.status}`);

  if (JOB_SECRET === "") {
    note("JOB_RUNNER_SECRET is not set for this script: skipping the authorised run");
    return;
  }

  const paymentsBefore = await rows("payments", "id,status", `order=id.asc`);
  const refundsBefore = await rows("refunds", "id,status", `order=id.asc`);

  const authorized = await fetch(`${BASE}/api/v1/jobs/reconcile-payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${JOB_SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const authorizedBody = await authorized.json().catch(() => null);

  check(
    "a valid job secret runs the reconciliation (200)",
    authorized.status === 200,
    `status=${authorized.status}`,
  );
  check(
    "the report covers the requested day",
    authorizedBody?.data?.report?.day === body.day,
    `day=${authorizedBody?.data?.report?.day}`,
  );
  check(
    "the first run computed a new report",
    authorizedBody?.data?.replayed === false,
    `replayed=${authorizedBody?.data?.replayed}`,
  );

  const replay = await fetch(`${BASE}/api/v1/jobs/reconcile-payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${JOB_SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ day: body.day }),
  });
  const replayBody = await replay.json().catch(() => null);

  check(
    "a re-run without refresh replays the stored report",
    replay.status === 200 &&
      replayBody?.data?.replayed === true &&
      replayBody?.data?.report?.generatedAt === authorizedBody?.data?.report?.generatedAt,
    `status=${replay.status} replayed=${replayBody?.data?.replayed}`,
  );

  const paymentsAfter = await rows("payments", "id,status", `order=id.asc`);
  const refundsAfter = await rows("refunds", "id,status", `order=id.asc`);
  check(
    "the reconciliation changed no payment or refund",
    JSON.stringify(paymentsBefore) === JSON.stringify(paymentsAfter) &&
      JSON.stringify(refundsBefore) === JSON.stringify(refundsAfter),
  );
}

// ---------------------------------------------------------------------------
// Fixtures and cleanup
// ---------------------------------------------------------------------------

let prepayOriginal = null;

async function enablePrepay() {
  // The server sees one localhost IP for every request, so the per-IP hourly
  // buckets are shared by repeated runs. Clear them first (local test
  // database only) so a previous run cannot turn this one into a 429.
  await db("rate_limit_events?id=gt.0", { method: "DELETE", prefer: "return=minimal" });
  const setting = await rows("settings", "key,value", "key=eq.prepay_required");
  prepayOriginal = setting[0]?.value ?? null;
  await db("settings?key=eq.prepay_required", {
    method: "PATCH",
    prefer: "return=minimal",
    body: { value: true },
  });
}

async function cleanup() {
  section("7. cleanup");

  if (prepayOriginal !== null) {
    await db("settings?key=eq.prepay_required", {
      method: "PATCH",
      prefer: "return=minimal",
      body: { value: prepayOriginal },
    });
  }

  if (createdAppointmentIds.length > 0) {
    const ids = createdAppointmentIds.join(",");
    await db(`notification_outbox?appointment_id=in.(${ids})`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  if (createdPaymentIds.length > 0) {
    const ids = createdPaymentIds.join(",");
    await db(`refunds?payment_id=in.(${ids})`, { method: "DELETE", prefer: "return=minimal" });
    await db(`payments?id=in.(${ids})`, { method: "DELETE", prefer: "return=minimal" });
  }

  if (createdAppointmentIds.length > 0) {
    const ids = createdAppointmentIds.join(",");
    await db(`appointments?id=in.(${ids})`, { method: "DELETE", prefer: "return=minimal" });
  }

  await db(`webhook_events?event_id=like.${TEST_TAG}*`, {
    method: "DELETE",
    prefer: "return=minimal",
  });

  // audit_log is append-only (the database rejects DELETE), so the
  // reconciliation report rows stay - they are the job's audit trail.
  const reports = await count("audit_log", `action=eq.payments.reconcile&entity_id=eq.${shopToday()}`);
  console.log(
    `  kept ${reports} append-only reconciliation audit row(s) for ${shopToday()} (cannot be deleted by design)`,
  );
  console.log(`  removed ${createdAppointmentIds.length} appointments and ${createdPaymentIds.length} payments`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (SUPABASE_URL === "" || SERVICE_KEY === "") {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to run the acceptance checks",
    );
  }

  const health = await api("/api/health");
  if (health.status !== 200) {
    throw new Error(`the server at ${BASE} is not healthy: ${health.status} ${health.text}`);
  }

  await loadCatalogue();
  const day = await findWorkingDay();
  workingDay = day.date;
  console.log(`Catalogue: haircut=${haircutId} barber=${barberId}; working day ${workingDay}`);

  await enablePrepay();

  try {
    const paidFixture = await duplicateWebhookTest();
    await lateWebhookTest();
    await staticRouteAudit();
    await callbackCheckTest();
    await refundAndReceiptTest(paidFixture);
    await reconciliationTest();
  } finally {
    await cleanup();
  }
}

main()
  .then(() => {
    console.log(`\n${passes} passed, ${failures} failed`);
    if (failures > 0) process.exitCode = 1;
  })
  .catch((error) => {
    console.error(`\nFATAL: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
