// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { epochSeconds } from "@/lib/automation/keys";
import { enqueueNotification } from "@/lib/data/outbox";
import type {
  NotificationRequest,
  Notifier,
  NotifierSendResult,
} from "@/lib/integrations/notifier";
import { loadBookingContext } from "@/lib/server/booking-context";
import {
  queueMissingConfirmedAppointmentMessages,
  runDueAutomationScan,
} from "@/lib/server/automation-scan";
import { cancelBooking, rescheduleBooking } from "@/lib/server/bookings";
import { hashManageToken } from "@/lib/server/manage-token";
import { runOutboxWorker } from "@/lib/server/outbox-worker";
import { offerFreedSlot, scanQueueUpdates } from "@/lib/server/queue";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Phase 5 acceptance, fake-clock verification (T6).
 *
 * Drives the real scan, worker, cancel and reschedule code against the real
 * local Supabase PostgreSQL, with `now` injected everywhere and a recording
 * fake notifier. Nothing in the logic under test is mocked; only the external
 * message provider is replaced (as in development, docs/SPEC.md §8).
 *
 * Requirements:
 * - a freshly reset local database: `pnpm db:start && pnpm db:reset`
 *   (no demo seed; the suite fails loudly if it finds staff rows),
 * - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the public
 *   reads of working hours and holidays run under RLS) and
 *   `SUPABASE_SERVICE_ROLE_KEY` set,
 * - `PHASE5_INTEGRATION=1` so the normal unit run skips it.
 *
 * Run from `apps/web`:
 *   $env:PHASE5_INTEGRATION = "1"
 *   pnpm exec vitest run lib/server/__integration__/phase5-fake-clock.test.ts
 *
 * The suite creates its own fixtures (customers, staff, one service, working
 * hours) and deletes them afterwards. The audit rows written by the real
 * cancel/reschedule services are append-only by design and stay.
 */

const ENABLED = process.env.PHASE5_INTEGRATION === "1";

/** Fresh-DB requirement: no other staff rows may exist. */
const RESET_REQUIRED_MESSAGE =
  "The Phase 5 fake-clock suite needs a freshly reset database (pnpm db:reset, no seed).";

function uuid(n: number): string {
  return `f5000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

// Fixtures owned by this suite (all prefixed f5000000-...).
const CUSTOMER_A = uuid(1); // booking consent granted
const CUSTOMER_B = uuid(2); // booking consent granted
const CUSTOMER_C = uuid(3); // no consent (only used by the queue scan)
const BARBER = uuid(11);
const OWNER = uuid(12);
const RECEPTIONIST = uuid(13);
const HAIRCUT = uuid(21);

const APPOINTMENT = {
  a2Boundary: uuid(101),
  a3Boundary: uuid(102),
  a7Late: uuid(103),
  a22Schedule: uuid(104),
  a6Freed: uuid(105),
  cancelAfter: uuid(106),
  cancelBefore: uuid(107),
  workerGuard: uuid(108),
  reschedule: uuid(109),
  tokenScrub: uuid(110),
  sweepMissing: uuid(111),
  sweepCancelled: uuid(112),
  txCancel: uuid(113),
  txReschedule: uuid(114),
  txConfirm: uuid(115),
} as const;

const QUEUE_ENTRY = { first: uuid(201), second: uuid(202), third: uuid(203) } as const;
const WAITLIST_ENTRY = uuid(210);

// Fixed fake-clock instants (UTC; the shop zone is Asia/Kolkata, UTC+5:30).
const FAKE = {
  a2Start: "2031-03-10T05:00:00.000Z", // 10:30 IST
  a3Start: "2031-03-11T05:00:00.000Z",
  a7Start: "2031-03-12T05:00:00.000Z",
  a22Start: "2031-03-13T05:30:00.000Z", // 11:00 IST
  a22Before: "2031-03-13T02:59:00.000Z", // 08:29 IST
  a22At: "2031-03-13T03:00:00.000Z", // 08:30 IST
  a22After: "2031-03-13T03:30:00.000Z", // 09:00 IST (opening)
  a22CatchUp: "2031-03-13T04:30:00.000Z", // 10:00 IST (opening + 1h, inside catch-up)
  a22AfterWindow: "2031-03-13T05:31:00.000Z", // 11:01 IST (opening + 2h + 1m, outside)
  a9Now: "2031-03-14T04:30:00.000Z", // 10:00 IST
  a6Freed: "2031-03-15T05:00:00.000Z", // 10:30 IST
  cancelAfterStart: "2031-03-16T05:00:00.000Z",
  cancelBeforeStart: "2031-03-17T05:00:00.000Z",
  workerGuardStart: "2031-03-18T05:00:00.000Z",
  rescheduleOld: "2031-03-19T05:00:00.000Z",
  rescheduleNew: "2031-03-20T05:00:00.000Z",
  tokenScrubStart: "2031-03-21T05:00:00.000Z",
  sweepStart: "2031-03-22T05:00:00.000Z",
  sweepCancelledStart: "2031-03-23T05:00:00.000Z",
  txCancelStart: "2031-03-24T05:00:00.000Z",
  txRescheduleOld: "2031-03-25T05:00:00.000Z",
  txRescheduleNew: "2031-03-26T05:00:00.000Z",
  txConfirmStart: "2031-03-27T05:00:00.000Z",
} as const;

/** Booked well before any reminder window (created_at of every fixture). */
const CREATED_LONG_AGO = "2031-03-01T00:00:00.000Z";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

function instant(iso: string, offsetMs: number): Date {
  return new Date(Date.parse(iso) + offsetMs);
}

interface OutboxRow {
  id: string;
  dedupe_key: string;
  status: string;
  last_error: string | null;
  scheduled_at: string;
  recipient: string;
  payload: Record<string, unknown>;
}

interface RecordedSend {
  idempotencyKey: string;
  channel: string;
  recipient: string;
  body: string;
}

let admin: SupabaseClient | null = null;

function db(): SupabaseClient {
  if (admin === null) {
    throw new Error("The local Supabase client is not configured.");
  }

  return admin;
}

function check(what: string, error: { message: string } | null): void {
  if (error !== null) {
    throw new Error(`${what}: ${error.message}`);
  }
}

async function insertRow(table: string, row: Record<string, unknown>): Promise<void> {
  const { error } = await db().from(table).insert(row);
  check(`insert into ${table}`, error);
}

async function updateRows(
  table: string,
  values: Record<string, unknown>,
  column: string,
  value: string,
): Promise<void> {
  const { error } = await db().from(table).update(values).eq(column, value);
  check(`update ${table}`, error);
}

type AutomationRuleRow = Record<string, unknown>;

/** Reads one seeded rule row so a rollback test can delete and restore it. */
async function readAutomationRule(code: string): Promise<AutomationRuleRow | null> {
  const { data, error } = await db().from("automation_rules").select("*").eq("code", code).maybeSingle();
  check(`read automation rule ${code}`, error);

  return (data ?? null) as AutomationRuleRow | null;
}

async function deleteAutomationRule(code: string): Promise<AutomationRuleRow> {
  const saved = await readAutomationRule(code);

  if (saved === null) {
    throw new Error(`automation rule ${code} is missing before the rollback test`);
  }

  const { error } = await db().from("automation_rules").delete().eq("code", code);
  check(`delete automation rule ${code}`, error);

  return saved;
}

async function restoreAutomationRule(saved: AutomationRuleRow): Promise<void> {
  const code = String(saved.code);
  const existing = await readAutomationRule(code);

  if (existing !== null) {
    return;
  }

  await insertRow("automation_rules", {
    code: saved.code,
    name: saved.name,
    description: saved.description ?? null,
    trigger_event: saved.trigger_event,
    channel: saved.channel ?? null,
    template_id: saved.template_id ?? null,
    timing_offset_minutes: saved.timing_offset_minutes ?? null,
    is_enabled: saved.is_enabled ?? true,
  });
}

async function appointmentStatus(id: string): Promise<{
  status: string;
  startsAt: string;
  cancelledAt: string | null;
}> {
  const { data, error } = await db()
    .from("appointments")
    .select("status, starts_at, cancelled_at")
    .eq("id", id)
    .single();
  check("read appointment", error);

  const row = data as { status: string; starts_at: string; cancelled_at: string | null };

  return { status: row.status, startsAt: row.starts_at, cancelledAt: row.cancelled_at };
}

async function outboxRows(where: {
  appointmentId?: string;
  customerId?: string;
  dedupePrefix?: string;
}): Promise<OutboxRow[]> {
  let query = db()
    .from("notification_outbox")
    .select("id, dedupe_key, status, last_error, scheduled_at, recipient, payload");

  if (where.appointmentId !== undefined) {
    query = query.eq("appointment_id", where.appointmentId);
  }

  if (where.customerId !== undefined) {
    query = query.eq("customer_id", where.customerId);
  }

  if (where.dedupePrefix !== undefined) {
    query = query.like("dedupe_key", `${where.dedupePrefix}%`);
  }

  const { data, error } = await query.order("dedupe_key", { ascending: true });
  check("read notification_outbox", error);

  return (data ?? []) as OutboxRow[];
}

function keyed(rows: readonly OutboxRow[], prefix: string): OutboxRow[] {
  return rows.filter((row) => row.dedupe_key.startsWith(`${prefix}:`));
}

/**
 * Empties the outbox between scenarios. Safe because the suite requires a
 * freshly reset database and owns every row it creates.
 */
async function resetOutbox(): Promise<void> {
  const { error } = await db()
    .from("notification_outbox")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
  check("clear notification_outbox", error);
}

async function scan(now: Date) {
  const result = await runDueAutomationScan({ now });

  if (result.status !== "ok") {
    throw new Error(`automation scan unavailable: ${result.error.code}`);
  }

  return result.data;
}

async function drain(now: Date) {
  const sends: RecordedSend[] = [];
  const notifier: Notifier = {
    channels: ["whatsapp", "sms", "email"],
    async send(request: NotificationRequest): Promise<NotifierSendResult> {
      sends.push({
        idempotencyKey: request.idempotencyKey,
        channel: request.channel,
        recipient: request.recipient,
        body: request.body,
      });

      return { status: "sent", providerMessageId: `recorded-${sends.length}` };
    },
  };
  const result = await runOutboxWorker({
    now,
    notifier,
    workerId: "phase5-fake-clock",
    batchSize: 100,
  });

  if (result.status !== "error" && result.status !== "ok") {
    throw new Error("unexpected worker result");
  }

  if (result.status !== "ok") {
    throw new Error(`outbox worker unavailable: ${result.error.code}`);
  }

  return { summary: result.data, sends };
}

function manageTokenFor(appointmentId: string): string {
  return `phase5-manage-${appointmentId}`;
}

async function insertAppointment(input: {
  id: string;
  customerId: string;
  startsAt: string;
  status?: "confirmed" | "cancelled" | "held";
  durationMinutes?: number;
}): Promise<void> {
  const durationMinutes = input.durationMinutes ?? 30;
  const blockedUntil = new Date(
    Date.parse(input.startsAt) + (durationMinutes + 5) * MINUTE_MS,
  ).toISOString();

  await insertRow("appointments", {
    id: input.id,
    customer_id: input.customerId,
    staff_id: BARBER,
    status: "held",
    source: "admin",
    starts_at: input.startsAt,
    blocked_until: blockedUntil,
    duration_minutes: durationMinutes,
    price_paise: 20000,
    manage_token_hash: hashManageToken(manageTokenFor(input.id)),
    created_at: CREATED_LONG_AGO,
  });
  await insertRow("appointment_services", {
    appointment_id: input.id,
    service_id: HAIRCUT,
    service_name: "Haircut",
    price_paise: 20000,
    duration_minutes: durationMinutes,
  });

  if (input.status === "confirmed") {
    await updateRows("appointments", { status: "confirmed" }, "id", input.id);
  } else if (input.status === "cancelled") {
    await updateRows("appointments", { status: "cancelled" }, "id", input.id);
  }
}

async function seedBaseFixtures(): Promise<void> {
  const { data: roles, error: rolesError } = await db().from("roles").select("id, code");
  check("read roles", rolesError);

  const roleId = (code: string): string => {
    const row = ((roles ?? []) as { id: string; code: string }[]).find(
      (candidate) => candidate.code === code,
    );

    if (row === undefined) {
      throw new Error(`role ${code} is missing`);
    }

    return row.id;
  };

  await insertRow("customers", {
    id: CUSTOMER_A,
    full_name: "Phase Five Customer A",
    mobile: "+919500000001",
  });
  await insertRow("customers", {
    id: CUSTOMER_B,
    full_name: "Phase Five Customer B",
    mobile: "+919500000002",
  });
  await insertRow("customers", {
    id: CUSTOMER_C,
    full_name: "Phase Five Customer C",
    mobile: "+919500000003",
  });
  await insertRow("consents", {
    customer_id: CUSTOMER_A,
    type: "booking_messages",
    granted: true,
    granted_at: CREATED_LONG_AGO,
    source: "test",
    policy_version: "test",
  });
  await insertRow("consents", {
    customer_id: CUSTOMER_B,
    type: "booking_messages",
    granted: true,
    granted_at: CREATED_LONG_AGO,
    source: "test",
    policy_version: "test",
  });

  await insertRow("staff", {
    id: BARBER,
    role_id: roleId("barber"),
    display_name: "Phase Five Barber",
    mobile: "+919500000011",
    is_active: true,
    is_bookable: true,
    sort_order: 2,
  });
  await insertRow("staff", {
    id: OWNER,
    role_id: roleId("owner"),
    display_name: "Phase Five Owner",
    mobile: "+919500000012",
    is_active: true,
    is_bookable: false,
    sort_order: 0,
  });
  await insertRow("staff", {
    id: RECEPTIONIST,
    role_id: roleId("receptionist"),
    display_name: "Phase Five Receptionist",
    mobile: "+919500000013",
    is_active: true,
    is_bookable: false,
    sort_order: 1,
  });

  await insertRow("services", {
    id: HAIRCUT,
    slug: "phase5-haircut",
    name: "Haircut",
    price_paise: 20000,
    duration_minutes: 30,
    is_published: true,
    sort_order: 1,
  });
  await insertRow("staff_services", { staff_id: BARBER, service_id: HAIRCUT });

  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await insertRow("working_hours", {
      staff_id: null,
      weekday,
      opens_at: "09:00",
      closes_at: "18:00",
    });
  }
}

async function cleanupFixtures(): Promise<void> {
  const appointmentFilter = Object.values(APPOINTMENT).join(",");
  const customerFilter = [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C].join(",");

  // Outbox first, then its delivery events cascade.
  await db()
    .from("notification_outbox")
    .delete()
    .or(
      `appointment_id.in.(${appointmentFilter}),customer_id.in.(${customerFilter}),dedupe_key.like.a22_staff_schedule:${BARBER}:%`,
    );

  // Appointments created by the A6 offer (hold) belong to the fixture customer.
  const { data: ownedAppointments } = await db()
    .from("appointments")
    .select("id")
    .in("customer_id", [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C]);
  const ownedIds = ((ownedAppointments ?? []) as { id: string }[]).map((row) => row.id);

  if (ownedIds.length > 0) {
    await db().from("notification_outbox").delete().in("appointment_id", ownedIds);
    await db().from("appointments").delete().in("id", ownedIds);
  }

  await db().from("waitlist").delete().in("customer_id", [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C]);
  await db().from("walkin_queue").delete().in("customer_id", [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C]);
  await db().from("consents").delete().in("customer_id", [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C]);
  await db().from("customers").delete().in("id", [CUSTOMER_A, CUSTOMER_B, CUSTOMER_C]);
  await db().from("working_hours").delete().is("staff_id", null);
  await db().from("staff_services").delete().eq("staff_id", BARBER);
  await db().from("staff").delete().in("id", [BARBER, OWNER, RECEPTIONIST]);
  await db().from("services").delete().eq("id", HAIRCUT);
}

describe.skipIf(!ENABLED)("Phase 5 acceptance: fake-clock verification (real DB)", () => {
  beforeAll(async () => {
    admin = getSupabaseAdminClient();

    if (admin === null) {
      throw new Error(
        "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set for the integration suite.",
      );
    }

    const { count, error } = await db()
      .from("staff")
      .select("id", { count: "exact", head: true });
    check("count staff", error);

    if ((count ?? 0) > 0) {
      throw new Error(RESET_REQUIRED_MESSAGE);
    }

    await seedBaseFixtures();
  });

  afterAll(async () => {
    if (admin !== null) {
      await cleanupFixtures();
    }
  });

  it("A19 respects quiet hours, the monthly cap and STOP at provider handoff", async () => {
    await resetOutbox();
    const rule = await readAutomationRule("a19_festival_greeting");
    if (typeof rule?.template_id !== "string") throw new Error("Missing A19 template");
    const templateId = rule.template_id;
    const consentId = uuid(501);
    await insertRow("consents", {
      id: consentId,
      customer_id: CUSTOMER_A,
      type: "marketing_messages",
      granted: true,
      granted_at: CREATED_LONG_AGO,
    });
    const enqueue = async (scheduledAt: string) => {
      const result = await enqueueNotification({
        dedupeKey: `a19_festival_greeting:${scheduledAt.slice(0, 10)}:${CUSTOMER_A}`,
        customerId: CUSTOMER_A,
        appointmentId: null,
        templateId,
        channel: "whatsapp",
        recipient: "+919500000001",
        payload: { festival_name: "Test", coupon_line: "Test offer." },
        scheduledAt,
        messageKind: "marketing",
      });
      expect(result.status).toBe("ok");
    };

    const evening = "2031-03-05T15:30:00.000Z"; // 21:00 IST
    await enqueue(evening);
    expect((await drain(new Date(evening))).summary.deferred).toBe(1);
    expect((await drain(new Date("2031-03-06T03:29:59Z"))).sends).toHaveLength(0);
    expect((await drain(new Date("2031-03-06T03:30:00Z"))).sends).toHaveLength(1);
    await enqueue("2031-03-07T04:00:00Z");
    await enqueue("2031-03-08T04:00:00Z");
    const batch = await drain(new Date("2031-03-08T05:00:00Z"));
    expect(batch.summary).toMatchObject({ sent: 1, skipped: 1 });
    expect(batch.sends).toHaveLength(1);

    // Next month has a fresh allowance. Revoke after enqueue, keeping booking consent.
    await enqueue("2031-04-01T05:00:00Z");
    await updateRows("consents", { granted: false, revoked_at: "2031-04-01T04:59:00Z" }, "id", consentId);
    const stopped = await drain(new Date("2031-04-01T05:00:00Z"));
    expect(stopped.sends).toHaveLength(0);
    expect(stopped.summary.skipped).toBe(1);
    await resetOutbox();
  });

  it("A2: nothing at 24 h + 1 min, one row exactly at 24 h, nothing on a repeat scan", async () => {
    const startsAt = FAKE.a2Start;
    const epoch = epochSeconds(startsAt);
    await insertAppointment({
      id: APPOINTMENT.a2Boundary,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    // 24 h + 1 min to go: outside the window. (The scan's healing sweep may
    // have queued this booking's A1 by now; only A2 rows are asserted here.)
    await scan(instant(startsAt, -24 * HOUR_MS - MINUTE_MS));
    expect(
      await outboxRows({
        appointmentId: APPOINTMENT.a2Boundary,
        dedupePrefix: "a2_day_before_reminder",
      }),
      "A2 must not be enqueued before the 24 h boundary",
    ).toHaveLength(0);

    // Exactly 24 h to go: the window's upper bound is inclusive.
    const atBoundary = await scan(instant(startsAt, -24 * HOUR_MS));
    const atRows = keyed(
      await outboxRows({ appointmentId: APPOINTMENT.a2Boundary }),
      "a2_day_before_reminder",
    );
    expect(atRows, "A2 enqueued exactly at 24 h before the start").toHaveLength(1);
    expect(atRows[0]?.dedupe_key).toBe(`a2_day_before_reminder:${APPOINTMENT.a2Boundary}:${epoch}`);
    expect(atRows[0]?.status).toBe("pending");
    expect(atBoundary.reminders[0]?.enqueued).toBe(1);

    // Same clock again: the unique key makes it a duplicate, not a second row.
    const repeated = await scan(instant(startsAt, -24 * HOUR_MS));
    expect(
      keyed(await outboxRows({ appointmentId: APPOINTMENT.a2Boundary }), "a2_day_before_reminder"),
      "a repeated scan adds no second A2 row",
    ).toHaveLength(1);
    expect(repeated.reminders[0]?.duplicates).toBe(1);
  });

  it("A3: nothing at 2 h + 1 min, one row exactly at 2 h, nothing on a repeat scan", async () => {
    const startsAt = FAKE.a3Start;
    const epoch = epochSeconds(startsAt);
    await insertAppointment({
      id: APPOINTMENT.a3Boundary,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    await scan(instant(startsAt, -2 * HOUR_MS - MINUTE_MS));
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.a3Boundary, dedupePrefix: "a3_final_reminder" }),
      "A3 must not be enqueued before the 2 h boundary",
    ).toHaveLength(0);

    await scan(instant(startsAt, -2 * HOUR_MS));
    const atRows = await outboxRows({
      appointmentId: APPOINTMENT.a3Boundary,
      dedupePrefix: "a3_final_reminder",
    });
    expect(atRows, "A3 enqueued exactly at 2 h before the start").toHaveLength(1);
    expect(atRows[0]?.dedupe_key).toBe(`a3_final_reminder:${APPOINTMENT.a3Boundary}:${epoch}`);

    await scan(instant(startsAt, -2 * HOUR_MS));
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.a3Boundary, dedupePrefix: "a3_final_reminder" }),
      "a repeated scan adds no second A3 row",
    ).toHaveLength(1);
  });

  it("A7: nothing 9 min late, customer + desk alerts exactly at 10 min, once", async () => {
    const startsAt = FAKE.a7Start;
    await insertAppointment({
      id: APPOINTMENT.a7Late,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    // 9 minutes late: the grace window excludes it. (The scan's healing sweep
    // may have queued this booking's A1 by now; only A7 rows are asserted.)
    await scan(instant(startsAt, 9 * MINUTE_MS));
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.a7Late, dedupePrefix: "a7_" }),
      "A7 must not fire before the 10-minute grace",
    ).toHaveLength(0);

    // Exactly 10 minutes late: starts_at = trigger instant (inclusive).
    await scan(instant(startsAt, 10 * MINUTE_MS));
    const customer = await outboxRows({
      appointmentId: APPOINTMENT.a7Late,
      dedupePrefix: "a7_late_alert",
    });
    const desk = await outboxRows({
      appointmentId: APPOINTMENT.a7Late,
      dedupePrefix: "a7_late_desk_alert",
    });
    expect(customer, "the customer late note fires at exactly 10 min").toHaveLength(1);
    expect(desk, "one desk alert per desk contact (owner + receptionist)").toHaveLength(2);

    // Repeated pass: same keys, no new rows.
    await scan(instant(startsAt, 10 * MINUTE_MS));
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.a7Late, dedupePrefix: "a7_late_alert" }),
      "a repeated pass adds no second A7 row",
    ).toHaveLength(1);
  });

  it("A22: nothing at 08:29, one at 08:30, catch-up after opening, nothing after the window", async () => {
    await insertAppointment({
      id: APPOINTMENT.a22Schedule,
      customerId: CUSTOMER_A,
      startsAt: FAKE.a22Start,
      status: "confirmed",
    });
    await resetOutbox();
    const a22Rows = () => outboxRows({ dedupePrefix: `a22_staff_schedule:${BARBER}` });

    const beforeScan = await scan(new Date(FAKE.a22Before));
    expect.soft(beforeScan.staffSchedule.enabled, "the A22 rule is enabled").toBe(true);
    expect
      .soft(await a22Rows(), "A22 must not fire before 30 min before opening")
      .toHaveLength(0);

    const atScan = await scan(new Date(FAKE.a22At));
    const atRows = await a22Rows();
    expect
      .soft(
        atRows,
        `A22 fires at exactly 30 min before opening: ${JSON.stringify(atScan.staffSchedule)}`,
      )
      .toHaveLength(1);
    expect.soft(atRows[0]?.dedupe_key).toBe(`a22_staff_schedule:${BARBER}:2031-03-13`);

    await scan(new Date(FAKE.a22At));
    expect.soft(await a22Rows(), "a repeated pass adds no second A22 row").toHaveLength(1);

    await scan(new Date(FAKE.a22After));
    expect.soft(await a22Rows(), "A22 does not fire again at opening time").toHaveLength(1);

    // Catch-up: with the pre-opening pass lost (scheduler downtime at the
    // trigger), a pass inside the bounded catch-up window still fires the
    // day's schedule exactly once, and not again after the window closes.
    await resetOutbox();
    await scan(new Date(FAKE.a22CatchUp));
    expect
      .soft(await a22Rows(), "A22 catch-up fires after opening when the trigger pass was missed")
      .toHaveLength(1);

    await scan(new Date(FAKE.a22CatchUp));
    expect.soft(await a22Rows(), "a repeated catch-up pass adds no second A22 row").toHaveLength(1);

    await scan(new Date(FAKE.a22AfterWindow));
    expect
      .soft(await a22Rows(), "A22 does not fire after the catch-up window closes")
      .toHaveLength(1);
  });

  it("A9: no message before exactly one person is ahead, once per person ahead", async () => {
    const now = new Date(FAKE.a9Now);
    const joined = (offsetMinutes: number) =>
      new Date(now.getTime() - offsetMinutes * MINUTE_MS).toISOString();

    await insertRow("walkin_queue", {
      id: QUEUE_ENTRY.first,
      customer_id: CUSTOMER_A,
      service_id: HAIRCUT,
      staff_id: BARBER,
      status: "waiting",
      joined_at: joined(30),
    });
    await insertRow("walkin_queue", {
      id: QUEUE_ENTRY.second,
      customer_id: CUSTOMER_B,
      service_id: HAIRCUT,
      staff_id: BARBER,
      status: "waiting",
      joined_at: joined(20),
    });
    await insertRow("walkin_queue", {
      id: QUEUE_ENTRY.third,
      customer_id: CUSTOMER_C,
      service_id: HAIRCUT,
      staff_id: BARBER,
      status: "waiting",
      joined_at: joined(10),
    });
    await resetOutbox();

    // Two and three people ahead: nobody is "next".
    const first = await scanQueueUpdates(now);
    expect(
      first.enqueued,
      `only the second entry has exactly one ahead: ${JSON.stringify(first)}`,
    ).toBe(1);
    expect(
      await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.second}` }),
      "the second entry gets one A9 row",
    ).toHaveLength(1);
    expect(
      await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.third}` }),
      "the third entry has two ahead and gets nothing",
    ).toHaveLength(0);

    // Repeat: duplicate, not a second row.
    await scanQueueUpdates(now);
    expect(
      await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.second}` }),
      "a repeated pass adds no second A9 row",
    ).toHaveLength(1);

    // First entry completes: second is now first (not "next"), third has one ahead.
    await updateRows("walkin_queue", { status: "completed" }, "id", QUEUE_ENTRY.first);
    await scanQueueUpdates(now);
    expect(
      await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.second}` }),
      "the second entry does not fire again once it is first",
    ).toHaveLength(1);
    const thirdRows = await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.third}` });
    expect(thirdRows, "the third entry fires once the second is the only one ahead").toHaveLength(1);
    expect(thirdRows[0]?.dedupe_key).toBe(
      `a9_queue_next:${QUEUE_ENTRY.third}:${QUEUE_ENTRY.second}`,
    );

    // Second starts service (still ahead): the third's key is unchanged.
    await updateRows("walkin_queue", { status: "in_service" }, "id", QUEUE_ENTRY.second);
    await scanQueueUpdates(now);
    expect(
      await outboxRows({ dedupePrefix: `a9_queue_next:${QUEUE_ENTRY.third}` }),
      "the same person ahead keeps the same key: no second message",
    ).toHaveLength(1);
  });

  it("A6: no offer for a slot still in the past, one offer when the slot frees, no second offer", async () => {
    const freed = FAKE.a6Freed;

    await insertAppointment({
      id: APPOINTMENT.a6Freed,
      customerId: CUSTOMER_A,
      startsAt: freed,
      status: "cancelled",
    });
    await insertRow("waitlist", {
      id: WAITLIST_ENTRY,
      customer_id: CUSTOMER_B,
      service_id: HAIRCUT,
      staff_id: BARBER,
      desired_from: new Date(Date.parse(freed) - HOUR_MS).toISOString(),
      desired_to: new Date(Date.parse(freed) + 2 * HOUR_MS).toISOString(),
      status: "waiting",
    });
    await resetOutbox();

    // The freed instant is already past: nothing is offered.
    await offerFreedSlot({
      appointmentId: APPOINTMENT.a6Freed,
      freedStartsAt: freed,
      freedStaffId: BARBER,
      now: instant(freed, HOUR_MS),
    });
    expect(
      await outboxRows({ dedupePrefix: "a6_waitlist_offer" }),
      "A6 must not offer a slot that is already in the past",
    ).toHaveLength(0);

    // Half an hour before the freed slot: the waiting customer is offered a hold.
    const offerNow = instant(freed, -30 * MINUTE_MS);
    await offerFreedSlot({
      appointmentId: APPOINTMENT.a6Freed,
      freedStartsAt: freed,
      freedStaffId: BARBER,
      now: offerNow,
    });
    const offers = await outboxRows({ dedupePrefix: "a6_waitlist_offer" });
    expect(offers, "A6 offers the freed slot once").toHaveLength(1);
    expect(offers[0]?.dedupe_key).toMatch(
      new RegExp(`^a6_waitlist_offer:[0-9a-f-]+:${WAITLIST_ENTRY}$`),
    );

    const { data: waitlistRow } = await db()
      .from("waitlist")
      .select("status, offered_appointment_id, offer_expires_at")
      .eq("id", WAITLIST_ENTRY)
      .single();
    const offered = waitlistRow as {
      status: string;
      offered_appointment_id: string | null;
      offer_expires_at: string | null;
    };
    expect(offered.status).toBe("offered");
    expect(offered.offered_appointment_id).not.toBeNull();
    // PostgREST renders timestamptz as +00:00, so compare instants.
    expect(Date.parse(offered.offer_expires_at ?? "")).toBe(
      offerNow.getTime() + 15 * MINUTE_MS,
    );

    // Repeat at the same clock: the customer is no longer waiting, the hold
    // occupies the slot, and the key is unique - still one offer.
    await offerFreedSlot({
      appointmentId: APPOINTMENT.a6Freed,
      freedStartsAt: freed,
      freedStaffId: BARBER,
      now: offerNow,
    });
    expect(
      await outboxRows({ dedupePrefix: "a6_waitlist_offer" }),
      "a repeated release adds no second A6 offer",
    ).toHaveLength(1);
  });

  it("cancel after reminders: pending reminders are superseded and never delivered", async () => {
    const startsAt = FAKE.cancelAfterStart;
    const now = instant(startsAt, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.cancelAfter,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    await scan(now);
    const queued = await outboxRows({
      appointmentId: APPOINTMENT.cancelAfter,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(queued, "the A2 reminder is queued before the cancel").toHaveLength(1);
    expect(queued[0]?.status).toBe("pending");

    const cancelled = await cancelBooking(
      APPOINTMENT.cancelAfter,
      manageTokenFor(APPOINTMENT.cancelAfter),
      {},
      now,
    );
    expect(cancelled.status, "the real cancel service succeeds").toBe("ok");

    const superseded = await outboxRows({
      appointmentId: APPOINTMENT.cancelAfter,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(superseded[0]?.status, "the queued reminder is superseded").toBe("cancelled");
    expect(superseded[0]?.last_error).toBe("superseded_by_booking_change");

    const { sends } = await drain(now);
    expect(
      sends.filter((send) => send.idempotencyKey.startsWith("a2_day_before_reminder")),
      "no reminder was delivered after the cancel",
    ).toHaveLength(0);
  });

  it("cancel before reminders: no reminder row is ever created", async () => {
    const startsAt = FAKE.cancelBeforeStart;
    const now = instant(startsAt, -48 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.cancelBefore,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    const cancelled = await cancelBooking(
      APPOINTMENT.cancelBefore,
      manageTokenFor(APPOINTMENT.cancelBefore),
      {},
      now,
    );
    expect(cancelled.status, "the real cancel service succeeds").toBe("ok");

    // Both reminder instants pass after the cancel.
    await scan(instant(startsAt, -24 * HOUR_MS));
    await scan(instant(startsAt, -2 * HOUR_MS));

    expect(
      await outboxRows({ appointmentId: APPOINTMENT.cancelBefore, dedupePrefix: "a2_" }),
      "no A2 row for a cancelled appointment",
    ).toHaveLength(0);
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.cancelBefore, dedupePrefix: "a3_" }),
      "no A3 row for a cancelled appointment",
    ).toHaveLength(0);

    const { sends } = await drain(instant(startsAt, -24 * HOUR_MS));
    expect(
      sends.filter(
        (send) =>
          send.idempotencyKey.startsWith("a2_") || send.idempotencyKey.startsWith("a3_"),
      ),
      "no reminder was delivered",
    ).toHaveLength(0);

    // A4 replay: simulate a crash after the cancel whose notice rows never
    // landed (outbox cleared), then replay the cancel. The already-cancelled
    // replay re-runs the dedupe-safe A4 path, recreating customer + barber
    // notices exactly once; a further replay adds nothing.
    await resetOutbox();
    const replayed = await cancelBooking(
      APPOINTMENT.cancelBefore,
      manageTokenFor(APPOINTMENT.cancelBefore),
      {},
      now,
    );
    expect(replayed.status, "the cancel replay succeeds").toBe("ok");
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.cancelBefore, dedupePrefix: "a4_" }),
      "the replay recreates the customer and barber A4 notices",
    ).toHaveLength(2);

    const replayedAgain = await cancelBooking(
      APPOINTMENT.cancelBefore,
      manageTokenFor(APPOINTMENT.cancelBefore),
      {},
      now,
    );
    expect(replayedAgain.status, "a second replay also succeeds").toBe("ok");
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.cancelBefore, dedupePrefix: "a4_" }),
      "a second replay adds no duplicate A4 rows (dedupe-safe)",
    ).toHaveLength(2);
  });

  it("worker re-check: a pending row for a cancelled or moved appointment is not sent", async () => {
    const startsAt = FAKE.workerGuardStart;
    const now = instant(startsAt, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.workerGuard,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    const { data: rule } = await db()
      .from("automation_rules")
      .select("template_id")
      .eq("code", "a2_day_before_reminder")
      .single();
    const templateId = (rule as { template_id: string | null }).template_id;

    if (templateId === null) {
      throw new Error("A2 rule has no template");
    }

    const enqueue = async (suffix: string, payloadStartsAt: string) => {
      const enqueued = await enqueueNotification({
        dedupeKey: `a2_day_before_reminder:${APPOINTMENT.workerGuard}:${suffix}`,
        customerId: CUSTOMER_A,
        appointmentId: APPOINTMENT.workerGuard,
        templateId,
        channel: "whatsapp",
        recipient: "+919500000001",
        payload: {
          appointmentId: APPOINTMENT.workerGuard,
          startsAt: payloadStartsAt,
          staff_name: "Phase Five Barber",
          manage_url: "http://localhost:3000/my-bookings",
        },
        scheduledAt: now.toISOString(),
      });

      if (enqueued.status !== "ok") {
        throw new Error("could not enqueue the guard row");
      }
    };

    // 1. A row queued for a start the appointment no longer has.
    await enqueue("100", "2031-03-17T05:00:00.000Z");
    let run = await drain(now);
    expect(
      run.sends.filter((send) => send.idempotencyKey.startsWith("a2_day_before_reminder")),
      "a moved appointment's stale row is not sent",
    ).toHaveLength(0);
    let rows = await outboxRows({ appointmentId: APPOINTMENT.workerGuard });
    expect(rows[0]?.status).toBe("skipped");
    expect(rows[0]?.last_error).toBe("appointment_rescheduled");

    // 2. The appointment is cancelled behind the worker's back; a row that is
    //    still pending must not be sent.
    await updateRows("appointments", { status: "cancelled" }, "id", APPOINTMENT.workerGuard);
    await enqueue("101", startsAt);
    run = await drain(now);
    expect(
      run.sends.filter((send) => send.idempotencyKey.startsWith("a2_day_before_reminder")),
      "a cancelled appointment's pending row is not sent",
    ).toHaveLength(0);
    rows = await outboxRows({ appointmentId: APPOINTMENT.workerGuard });
    const pendingAfter = rows.find((row) => row.dedupe_key.endsWith(":101"));
    expect(pendingAfter?.status).toBe("skipped");
    expect(pendingAfter?.last_error).toBe("appointment_cancelled");
  });

  it("terminal scrub: a sent A1 row does not retain the raw manage token", async () => {
    const startsAt = FAKE.tokenScrubStart;
    const now = instant(startsAt, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.tokenScrub,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    const { data: rule } = await db()
      .from("automation_rules")
      .select("template_id")
      .eq("code", "a1_booking_confirmation")
      .single();
    const templateId = (rule as { template_id: string | null }).template_id;

    if (templateId === null) {
      throw new Error("A1 rule has no template");
    }

    const rawToken = manageTokenFor(APPOINTMENT.tokenScrub);
    const enqueued = await enqueueNotification({
      dedupeKey: `a1_booking_confirmation:${APPOINTMENT.tokenScrub}`,
      customerId: CUSTOMER_A,
      appointmentId: APPOINTMENT.tokenScrub,
      templateId,
      channel: "whatsapp",
      recipient: "+919500000001",
      payload: {
        appointmentId: APPOINTMENT.tokenScrub,
        startsAt,
        staff_name: "Phase Five Barber",
        services: "Haircut",
        amountPaise: 20000,
        manage_url: "http://localhost:3000/my-bookings",
        calendar_line: `Add to calendar: http://localhost:3000/api/v1/bookings/${APPOINTMENT.tokenScrub}/calendar.ics?token=${rawToken}`,
      },
      scheduledAt: now.toISOString(),
    });
    expect(enqueued.status, "the A1 row enqueues").toBe("ok");

    const { sends } = await drain(now);
    const a1Sends = sends.filter((send) =>
      send.idempotencyKey.startsWith("a1_booking_confirmation"),
    );
    expect(a1Sends, "the customer receives the calendar link").toHaveLength(1);
    expect(a1Sends[0]?.body).toContain("calendar.ics?token=");

    const rows = await outboxRows({ appointmentId: APPOINTMENT.tokenScrub });
    expect(rows[0]?.status, "the A1 row is sent").toBe("sent");
    expect(rows[0]?.payload.calendar_line, "the terminal payload is scrubbed").toBe("");
    expect(
      JSON.stringify(rows[0]?.payload ?? {}),
      "the raw manage token is not retained on the sent row",
    ).not.toContain(rawToken);
  });

  it("reschedule: the old reminders never send, the new ones do", async () => {
    const oldStart = FAKE.rescheduleOld;
    const newStart = FAKE.rescheduleNew;
    const now = instant(oldStart, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.reschedule,
      customerId: CUSTOMER_A,
      startsAt: oldStart,
      status: "confirmed",
    });
    await resetOutbox();

    await scan(now);
    const oldEpoch = epochSeconds(oldStart);
    const queuedOld = await outboxRows({
      appointmentId: APPOINTMENT.reschedule,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(queuedOld).toHaveLength(1);
    expect(queuedOld[0]?.dedupe_key).toBe(
      `a2_day_before_reminder:${APPOINTMENT.reschedule}:${oldEpoch}`,
    );

    const moved = await rescheduleBooking(
      APPOINTMENT.reschedule,
      manageTokenFor(APPOINTMENT.reschedule),
      { startsAt: newStart },
      now,
    );
    const contextProbe =
      moved.status === "error"
        ? await loadBookingContext(
            HAIRCUT,
            instant(newStart, -2 * 24 * HOUR_MS),
            instant(newStart, 2 * 24 * HOUR_MS),
            { excludeAppointmentId: APPOINTMENT.reschedule },
          )
        : null;
    expect(
      moved.status,
      `the real reschedule service succeeds: ${moved.status === "error" ? moved.error.code : ""} context=${contextProbe?.status ?? "n/a"}${
        contextProbe?.status === "error" ? `/${contextProbe.error.code}` : ""
      }`,
    ).toBe("ok");

    const afterMove = await outboxRows({
      appointmentId: APPOINTMENT.reschedule,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(afterMove[0]?.status, "the old reminder is superseded").toBe("cancelled");

    // The new start's own 24 h boundary enqueues a new key.
    const newEpoch = epochSeconds(newStart);
    await scan(instant(newStart, -24 * HOUR_MS));
    const newRows = await outboxRows({
      appointmentId: APPOINTMENT.reschedule,
      dedupePrefix: "a2_day_before_reminder",
    });
    const fresh = newRows.filter((row) => row.dedupe_key.endsWith(`:${newEpoch}`));
    expect(fresh, "the rescheduled start gets its own A2 row").toHaveLength(1);
    expect(fresh[0]?.status).toBe("pending");

    const { sends } = await drain(instant(newStart, -24 * HOUR_MS));
    expect(
      sends.filter((send) => send.idempotencyKey.endsWith(`:${oldEpoch}`)),
      "the old reminder was never delivered",
    ).toHaveLength(0);
    const finalRows = await outboxRows({
      appointmentId: APPOINTMENT.reschedule,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(
      sends.filter(
        (send) =>
          send.idempotencyKey === `a2_day_before_reminder:${APPOINTMENT.reschedule}:${newEpoch}`,
      ),
      `the new reminder is delivered: ${JSON.stringify(
        finalRows.map((row) => ({ key: row.dedupe_key, status: row.status, error: row.last_error })),
      )}`,
    ).toHaveLength(1);
  });

  it("healing sweep: a confirmed appointment with no outbox rows gets A1 + due A2/A3 exactly once", async () => {
    const startsAt = FAKE.sweepStart;
    await insertAppointment({
      id: APPOINTMENT.sweepMissing,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();

    // Two hours before the start both reminder windows are due.
    const now = instant(startsAt, -2 * HOUR_MS);
    const swept = await queueMissingConfirmedAppointmentMessages(now);
    expect(swept.status, "the sweep runs").toBe("ok");

    if (swept.status === "ok") {
      expect(swept.data.confirmations.enqueued).toBeGreaterThanOrEqual(1);
    }

    const epoch = epochSeconds(startsAt);
    expect(
      await outboxRows({
        appointmentId: APPOINTMENT.sweepMissing,
        dedupePrefix: "a1_booking_confirmation",
      }),
      "the missing A1 was queued by the sweep",
    ).toHaveLength(1);
    expect(
      await outboxRows({
        appointmentId: APPOINTMENT.sweepMissing,
        dedupePrefix: "a2_day_before_reminder",
      }),
      "the due A2 was queued by the same sweep",
    ).toHaveLength(1);
    const a3 = await outboxRows({
      appointmentId: APPOINTMENT.sweepMissing,
      dedupePrefix: "a3_final_reminder",
    });
    expect(a3, "the due A3 was queued by the same sweep").toHaveLength(1);
    expect(a3[0]?.dedupe_key).toBe(`a3_final_reminder:${APPOINTMENT.sweepMissing}:${epoch}`);

    // Repeat: the A1 exists now, so the candidate list skips this booking and
    // the reminder keys dedupe - still exactly one row each.
    await queueMissingConfirmedAppointmentMessages(now);
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.sweepMissing }),
      "a repeated sweep adds no second row for this appointment",
    ).toHaveLength(3);
  });

  it("healing sweep: a cancelled appointment is never offered a message", async () => {
    await insertAppointment({
      id: APPOINTMENT.sweepCancelled,
      customerId: CUSTOMER_A,
      startsAt: FAKE.sweepCancelledStart,
      status: "cancelled",
    });
    await resetOutbox();

    const swept = await queueMissingConfirmedAppointmentMessages(
      instant(FAKE.sweepCancelledStart, -2 * HOUR_MS),
    );
    expect(swept.status, "the sweep runs").toBe("ok");
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.sweepCancelled }),
      "no A1/A2/A3 row for a cancelled appointment",
    ).toHaveLength(0);
  });

  it("transactional cancel: a missing A4 rule rolls the real cancel back, then it succeeds", async () => {
    const startsAt = FAKE.txCancelStart;
    const now = instant(startsAt, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.txCancel,
      customerId: CUSTOMER_A,
      startsAt,
      status: "confirmed",
    });
    await resetOutbox();
    await scan(now);

    const queued = await outboxRows({
      appointmentId: APPOINTMENT.txCancel,
      dedupePrefix: "a2_day_before_reminder",
    });
    expect(queued, "the A2 reminder is pending before the cancel").toHaveLength(1);
    expect(queued[0]?.status).toBe("pending");

    const savedRule = await deleteAutomationRule("a4_booking_change");
    try {
      const failed = await cancelBooking(APPOINTMENT.txCancel, manageTokenFor(APPOINTMENT.txCancel), {}, now);
      expect(failed.status, "the cancel answers an error when its A4 row cannot be queued").toBe(
        "error",
      );
      if (failed.status === "error") {
        expect(failed.error.code).toBe("INTERNAL_ERROR");
      }

      const after = await appointmentStatus(APPOINTMENT.txCancel);
      expect(after.status, "the appointment is still confirmed after the failed cancel").toBe(
        "confirmed",
      );
      expect(after.cancelledAt, "no cancellation timestamp was committed").toBeNull();

      const reminders = await outboxRows({
        appointmentId: APPOINTMENT.txCancel,
        dedupePrefix: "a2_day_before_reminder",
      });
      expect(reminders[0]?.status, "the pending reminder was not superseded").toBe("pending");
      expect(
        await outboxRows({ appointmentId: APPOINTMENT.txCancel, dedupePrefix: "a4_" }),
        "no A4 row was committed by the failed cancel",
      ).toHaveLength(0);
    } finally {
      await restoreAutomationRule(savedRule);
    }

    const cancelled = await cancelBooking(
      APPOINTMENT.txCancel,
      manageTokenFor(APPOINTMENT.txCancel),
      {},
      now,
    );
    expect(cancelled.status, "the same cancel succeeds once the rule is back").toBe("ok");
    expect((await appointmentStatus(APPOINTMENT.txCancel)).status).toBe("cancelled");
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.txCancel, dedupePrefix: "a4_" }),
      "the successful cancel queues customer + barber A4",
    ).toHaveLength(2);
  });

  it("transactional reschedule: a missing A4 rule rolls the real move back, then it succeeds", async () => {
    const oldStart = FAKE.txRescheduleOld;
    const newStart = FAKE.txRescheduleNew;
    const now = instant(oldStart, -24 * HOUR_MS);
    await insertAppointment({
      id: APPOINTMENT.txReschedule,
      customerId: CUSTOMER_A,
      startsAt: oldStart,
      status: "confirmed",
    });
    await resetOutbox();
    await scan(now);

    expect(
      await outboxRows({ appointmentId: APPOINTMENT.txReschedule, dedupePrefix: "a2_" }),
      "the old A2 reminder is pending before the move",
    ).toHaveLength(1);

    const savedRule = await deleteAutomationRule("a4_barber_change");
    try {
      const failed = await rescheduleBooking(
        APPOINTMENT.txReschedule,
        manageTokenFor(APPOINTMENT.txReschedule),
        { startsAt: newStart },
        now,
      );
      expect(failed.status, "the reschedule answers an error when its A4 row cannot be queued").toBe(
        "error",
      );
      if (failed.status === "error") {
        expect(failed.error.code).toBe("INTERNAL_ERROR");
      }

      const after = await appointmentStatus(APPOINTMENT.txReschedule);
      expect(Date.parse(after.startsAt), "the booking kept its old start").toBe(
        Date.parse(oldStart),
      );

      const reminders = await outboxRows({
        appointmentId: APPOINTMENT.txReschedule,
        dedupePrefix: "a2_day_before_reminder",
      });
      expect(reminders[0]?.status, "the pending reminder was not superseded").toBe("pending");
      expect(
        await outboxRows({ appointmentId: APPOINTMENT.txReschedule, dedupePrefix: "a4_" }),
        "no A4 row was committed by the failed reschedule",
      ).toHaveLength(0);
    } finally {
      await restoreAutomationRule(savedRule);
    }

    const moved = await rescheduleBooking(
      APPOINTMENT.txReschedule,
      manageTokenFor(APPOINTMENT.txReschedule),
      { startsAt: newStart },
      now,
    );
    expect(moved.status, "the same reschedule succeeds once the rule is back").toBe("ok");
    expect(Date.parse((await appointmentStatus(APPOINTMENT.txReschedule)).startsAt)).toBe(
      Date.parse(newStart),
    );
    expect(
      await outboxRows({ appointmentId: APPOINTMENT.txReschedule, dedupePrefix: "a4_" }),
      "the successful reschedule queues customer + barber A4",
    ).toHaveLength(2);
  });

  it("transactional confirm RPC: a missing A1 rule leaves the hold held, then it confirms with A1", async () => {
    await insertAppointment({
      id: APPOINTMENT.txConfirm,
      customerId: CUSTOMER_A,
      startsAt: FAKE.txConfirmStart,
      status: "held",
    });
    await updateRows(
      "appointments",
      { hold_expires_at: "2031-03-01T00:05:00.000Z" },
      "id",
      APPOINTMENT.txConfirm,
    );
    await resetOutbox();

    const savedRule = await deleteAutomationRule("a1_booking_confirmation");
    try {
      const { data, error } = await db().rpc("confirm_booking_with_confirmation", {
        p_appointment_id: APPOINTMENT.txConfirm,
        p_customer_id: CUSTOMER_A,
        p_now: "2031-03-01T00:00:00.000Z",
        p_manage_url: "http://localhost:3000/my-bookings",
        p_calendar_line: "",
      });
      expect(error, "the RPC fails when the A1 rule is missing").not.toBeNull();
      expect(data, "no success is reported").not.toBe(true);

      const after = await appointmentStatus(APPOINTMENT.txConfirm);
      expect(after.status, "the appointment is still held after the failed confirm").toBe("held");
      expect(
        await outboxRows({
          appointmentId: APPOINTMENT.txConfirm,
          dedupePrefix: "a1_booking_confirmation",
        }),
        "no A1 row was committed by the failed confirm",
      ).toHaveLength(0);
    } finally {
      await restoreAutomationRule(savedRule);
    }

    const { data, error } = await db().rpc("confirm_booking_with_confirmation", {
      p_appointment_id: APPOINTMENT.txConfirm,
      p_customer_id: CUSTOMER_A,
      p_now: "2031-03-01T00:00:00.000Z",
      p_manage_url: "http://localhost:3000/my-bookings",
      p_calendar_line: "",
    });
    expect(error, "the same confirm succeeds once the rule is back").toBeNull();
    expect(data).toBe(true);
    expect((await appointmentStatus(APPOINTMENT.txConfirm)).status).toBe("confirmed");
    expect(
      await outboxRows({
        appointmentId: APPOINTMENT.txConfirm,
        dedupePrefix: "a1_booking_confirmation",
      }),
      "the successful confirm queues exactly one A1",
    ).toHaveLength(1);
  });
});
