import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const workerData = vi.hoisted(() => ({
  claimOutboxBatch: vi.fn(),
  deferOutboxRow: vi.fn(),
  failStaleOutboxLease: vi.fn(),
  findOutboxAppointment: vi.fn(),
  findOutboxTemplate: vi.fn(),
  insertOutboxDeliveryEvent: vi.fn(),
  listMarketingSentAt: vi.fn(),
  listStaleOutboxLeases: vi.fn(),
  markOutboxFailed: vi.fn(),
  markOutboxRetry: vi.fn(),
  markOutboxSendStarted: vi.fn(),
  reserveMarketingSend: vi.fn(),
  markOutboxSent: vi.fn(),
  markOutboxSkipped: vi.fn(),
  requeueStaleOutboxLease: vi.fn(),
}));

vi.mock("@/lib/data/outbox-worker", () => workerData);

const bookingData = vi.hoisted(() => ({
  findCustomerById: vi.fn(),
  getBookingSettings: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const customerData = vi.hoisted(() => ({ listConsents: vi.fn() }));

vi.mock("@/lib/data/customer", () => customerData);

const outboxData = vi.hoisted(() => ({ findAutomationRuleByCode: vi.fn() }));

vi.mock("@/lib/data/outbox", () => outboxData);

import type { ClaimedOutboxRow } from "@/lib/data/outbox-worker";
import type { NotificationChannel, Notifier } from "@/lib/integrations/notifier";
import { buildTemplateVariables, runOutboxWorker } from "./outbox-worker";

const NOW = new Date("2026-12-16T10:00:00.000Z"); // 3:30 PM in Kolkata
const QUIET_NOW = new Date("2026-12-16T16:30:00.000Z"); // 10 PM in Kolkata
const WORKER = "worker-1";

const ROW: ClaimedOutboxRow = {
  id: "outbox-1",
  dedupeKey: "a12_payment_receipt:appointment-1:payment-1",
  customerId: "customer-1",
  appointmentId: "appointment-1",
  templateId: "template-1",
  channel: "whatsapp",
  recipient: "+919876543210",
  payload: { amountPaise: 10000, payment_id: "payment-1" },
  attempts: 1,
  maxAttempts: 3,
  sendStartedAt: null,
  messageKind: "utility",
};

const TEMPLATE = {
  id: "template-1",
  code: "a12_payment_receipt",
  name: "A12 payment and receipt",
  channel: "whatsapp",
  language: "en",
  body: "Hi {{customer_name}}, your payment of {{amount}} is received.",
  variables: ["customer_name", "amount"],
  providerTemplateName: "a12_payment_receipt",
  isActive: true,
};

interface TestNotifier {
  channels: readonly NotificationChannel[];
  send: Mock<Notifier["send"]>;
}

function createNotifier(overrides: Partial<Notifier> = {}): TestNotifier {
  return {
    channels: ["whatsapp", "sms", "email"] as readonly NotificationChannel[],
    send: vi.fn<Notifier["send"]>(async () => ({
      status: "sent" as const,
      providerMessageId: "provider-1",
    })),
    ...overrides,
  } as TestNotifier;
}

function setup(overrides: { row?: Partial<ClaimedOutboxRow> } = {}) {
  workerData.claimOutboxBatch.mockResolvedValue({
    status: "ok",
    data: [{ ...ROW, ...overrides.row }],
  });
  workerData.listStaleOutboxLeases.mockResolvedValue({ status: "ok", data: [] });
  workerData.markOutboxSendStarted.mockResolvedValue({ status: "ok", data: true });
  workerData.reserveMarketingSend.mockResolvedValue("started");
  workerData.markOutboxSent.mockResolvedValue({ status: "ok", data: true });
  workerData.markOutboxRetry.mockResolvedValue({ status: "ok", data: true });
  workerData.markOutboxFailed.mockResolvedValue({ status: "ok", data: true });
  workerData.markOutboxSkipped.mockResolvedValue({ status: "ok", data: true });
  workerData.deferOutboxRow.mockResolvedValue({ status: "ok", data: true });
  workerData.insertOutboxDeliveryEvent.mockResolvedValue({ status: "ok", data: true });
  workerData.findOutboxTemplate.mockResolvedValue({ status: "ok", data: TEMPLATE });
  workerData.findOutboxAppointment.mockResolvedValue({
    status: "ok",
    data: { id: "appointment-1", status: "confirmed", startsAt: "2026-12-17T10:00:00.000Z" },
  });
  workerData.listMarketingSentAt.mockResolvedValue({ status: "ok", data: [] });
  outboxData.findAutomationRuleByCode.mockResolvedValue({
    status: "ok",
    data: {
      id: "rule-1",
      code: "a12_payment_receipt",
      name: "A12",
      triggerEvent: "payment.captured",
      channel: "whatsapp",
      templateId: "template-1",
      isEnabled: true,
    },
  });
  bookingData.findCustomerById.mockResolvedValue({
    status: "ok",
    data: { id: "customer-1", fullName: "Asha", mobile: "+919876543210" },
  });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  customerData.listConsents.mockResolvedValue({
    status: "ok",
    data: [{ type: "booking_messages", granted: true }],
  });
}

async function run(
  notifier: TestNotifier = createNotifier(),
  now: Date = NOW,
  workerId: string = WORKER,
) {
  const result = await runOutboxWorker({ now, workerId, notifier });
  expect(result.status).toBe("ok");

  if (result.status !== "ok") {
    throw new Error("unexpected worker error");
  }

  return { summary: result.data, notifier };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runOutboxWorker", () => {
  it("sends one due row once, with the rendered body and the dedupe key as idempotency key", async () => {
    setup();

    const { summary, notifier } = await run();

    expect(summary).toEqual({
      claimed: 1,
      sent: 1,
      skipped: 0,
      deferred: 0,
      retried: 0,
      failed: 0,
      recovered: 0,
    });
    expect(workerData.claimOutboxBatch).toHaveBeenCalledWith({
      workerId: WORKER,
      limit: 10,
      nowIso: NOW.toISOString(),
    });
    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(notifier.send).toHaveBeenCalledWith({
      channel: "whatsapp",
      recipient: "+919876543210",
      templateCode: "a12_payment_receipt",
      providerTemplateName: "a12_payment_receipt",
      templateVariables: ["customer_name", "amount"],
      language: "en",
      subject: "A12 payment and receipt",
      body: "Hi Asha, your payment of ₹100 is received.",
      variables: expect.objectContaining({ amountPaise: 10000, amount: "₹100" }),
      idempotencyKey: "a12_payment_receipt:appointment-1:payment-1",
    });
    expect(workerData.markOutboxSent).toHaveBeenCalledWith({
      id: "outbox-1",
      workerId: WORKER,
      providerMessageId: "provider-1",
      nowIso: NOW.toISOString(),
      // Terminal rows carry the scrubbed payload (see scrubOutboxPayload).
      payload: { amountPaise: 10000, payment_id: "payment-1" },
    });
    expect(workerData.insertOutboxDeliveryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ outboxId: "outbox-1", eventType: "sent", status: "sent" }),
    );
  });

  it("does nothing when the claim returns no due rows", async () => {
    setup();
    workerData.claimOutboxBatch.mockResolvedValue({ status: "ok", data: [] });

    const { summary, notifier } = await run();

    expect(summary.claimed).toBe(0);
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("routes an owner report to email when the recipient is an email and email is configured", async () => {
    setup({
      row: {
        dedupeKey: "a25_weekly_report:none:week-1",
        channel: "whatsapp",
        recipient: "owner@example.test",
      },
    });

    const { summary, notifier } = await run();

    expect(notifier.send).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "email", recipient: "owner@example.test" }),
    );
    expect(summary.sent).toBe(1);
  });

  it("dead-letters when no configured adapter can carry the message", async () => {
    setup();
    const notifier = createNotifier({ channels: [] });

    const { summary } = await run(notifier);

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error: "channel_unavailable: channel_not_configured" }),
    );
    expect(summary.failed).toBe(1);
  });

  it("uses SMS only as an essential fallback when an SMS adapter exists", async () => {
    setup();
    const notifier = createNotifier({ channels: ["sms"] });

    await run(notifier);

    expect(notifier.send).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", recipient: "+919876543210" }),
    );
  });

  it("never sends marketing over SMS", async () => {
    setup({ row: { messageKind: "marketing" } });
    customerData.listConsents.mockResolvedValue({
      status: "ok",
      data: [{ type: "marketing_messages", granted: true }],
    });
    workerData.listMarketingSentAt.mockResolvedValue({ status: "ok", data: [] });
    const notifier = createNotifier({ channels: ["sms"] });

    const { summary } = await run(notifier);

    expect(notifier.send).not.toHaveBeenCalled();
    expect(summary.failed).toBe(1);
  });

  it("falls back to the default shop zone when settings cannot be read", async () => {
    setup();
    bookingData.getBookingSettings.mockResolvedValue({ status: "error" });

    const { summary } = await run();

    expect(summary.sent).toBe(1);
  });

  it("skips a cancelled appointment without sending", async () => {
    setup();
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "cancelled", startsAt: "2026-12-17T10:00:00.000Z" },
    });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith({
      id: "outbox-1",
      workerId: WORKER,
      reason: "appointment_cancelled",
      payload: { amountPaise: 10000, payment_id: "payment-1" },
    });
    expect(summary.skipped).toBe(1);
  });

  it("skips when the booking consent is missing", async () => {
    setup();
    customerData.listConsents.mockResolvedValue({ status: "ok", data: [] });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "booking_consent_missing" }),
    );
    expect(summary.skipped).toBe(1);
  });

  it("skips when the automation is switched off", async () => {
    setup();
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: {
        id: "rule-1",
        code: "a12_payment_receipt",
        name: "A12",
        triggerEvent: "payment.captured",
        channel: "whatsapp",
        templateId: "template-1",
        isEnabled: false,
      },
    });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "automation_disabled" }),
    );
    expect(summary.skipped).toBe(1);
  });

  it("dead-letters with automation_missing when the rule row is missing (fail closed)", async () => {
    setup();
    outboxData.findAutomationRuleByCode.mockResolvedValue({ status: "ok", data: null });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: "outbox-1", error: "automation_missing" }),
    );
    expect(workerData.markOutboxSkipped).not.toHaveBeenCalled();
    expect(summary.failed).toBe(1);
    expect(summary.sent).toBe(0);
  });

  it("dead-letters with automation_missing when the dedupe key carries no rule code", async () => {
    setup({ row: { dedupeKey: ":no-rule" } });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error: "automation_missing" }),
    );
    expect(summary.failed).toBe(1);
  });

  it("scrubs raw-token material from the payload on a terminal sent row", async () => {
    setup({
      row: {
        payload: {
          amountPaise: 10000,
          calendar_line:
            "Add to calendar: https://example.test/api/v1/bookings/appointment-1/calendar.ics?token=raw-secret",
          manage_token: "raw-secret",
          manage_url: "https://example.test/my-bookings?token=raw-secret&from=a1",
        },
      },
    });

    const { summary } = await run();

    expect(summary.sent).toBe(1);
    expect(workerData.markOutboxSent).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          amountPaise: 10000,
          calendar_line: "",
          manage_token: "[redacted]",
          manage_url: "https://example.test/my-bookings?token=[redacted]&from=a1",
        },
      }),
    );
    expect(JSON.stringify(workerData.markOutboxSent.mock.calls)).not.toContain("raw-secret");
  });

  it("scrubs the payload on a terminal skipped row too", async () => {
    setup({
      row: {
        payload: {
          amountPaise: 10000,
          calendar_line: "Add to calendar: https://example.test/x?token=raw-secret",
        },
      },
    });
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "cancelled", startsAt: "2026-12-17T10:00:00.000Z" },
    });

    await run();

    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: "appointment_cancelled",
        payload: { amountPaise: 10000, calendar_line: "" },
      }),
    );
    expect(JSON.stringify(workerData.markOutboxSkipped.mock.calls)).not.toContain("raw-secret");
  });

  it("skips when the customer no longer exists", async () => {
    setup();
    bookingData.findCustomerById.mockResolvedValue({ status: "ok", data: null });

    const { notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "customer_missing" }),
    );
  });

  it("defers marketing in quiet hours to 9 AM instead of sending", async () => {
    setup({ row: { messageKind: "marketing" } });
    customerData.listConsents.mockResolvedValue({
      status: "ok",
      data: [{ type: "marketing_messages", granted: true }],
    });

    const { summary, notifier } = await run(createNotifier(), QUIET_NOW);

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.deferOutboxRow).toHaveBeenCalledWith({
      id: "outbox-1",
      workerId: WORKER,
      scheduledAtIso: "2026-12-17T03:30:00.000Z", // 9 AM in Kolkata
      attempts: 1,
      reason: "quiet_hours",
    });
    expect(summary.deferred).toBe(1);
  });

  it("skips marketing at the monthly cap", async () => {
    setup({ row: { messageKind: "marketing" } });
    customerData.listConsents.mockResolvedValue({
      status: "ok",
      data: [{ type: "marketing_messages", granted: true }],
    });
    workerData.listMarketingSentAt.mockResolvedValue({
      status: "ok",
      data: ["2026-12-02T10:00:00.000Z", "2026-12-10T10:00:00.000Z"],
    });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "marketing_cap_reached" }),
    );
    expect(summary.skipped).toBe(1);
  });

  it.each(["lost", "marketing_cap_reached", "marketing_consent_missing", "quiet_hours"])(
    "does not send after a last-moment marketing reservation failure (%s)",
    async (reason) => {
      setup({ row: { messageKind: "marketing", dedupeKey: "a19_festival_greeting:test" } });
      customerData.listConsents.mockResolvedValue({
        status: "ok",
        data: [{ type: "marketing_messages", granted: true }],
      });
      workerData.reserveMarketingSend.mockResolvedValue(reason);
      const { notifier } = await run();
      expect(workerData.reserveMarketingSend).toHaveBeenCalledOnce();
      expect(workerData.markOutboxSendStarted).not.toHaveBeenCalled();
      expect(notifier.send).not.toHaveBeenCalled();
      if (reason !== "lost")
        expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
          expect.objectContaining({ reason }),
        );
    },
  );

  it("sends marketing with consent, daytime and room under the cap", async () => {
    setup({ row: { messageKind: "marketing" } });
    customerData.listConsents.mockResolvedValue({
      status: "ok",
      data: [{ type: "marketing_messages", granted: true }],
    });
    workerData.listMarketingSentAt.mockResolvedValue({
      status: "ok",
      data: ["2026-12-02T10:00:00.000Z"],
    });

    const { summary, notifier } = await run();

    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(summary.sent).toBe(1);
  });

  it("blocks a retention message after a STOP: marketing consent is revoked", async () => {
    setup({
      row: { dedupeKey: "a15_thank_you_review:appointment-1", messageKind: "marketing" },
    });
    customerData.listConsents.mockResolvedValue({
      status: "ok",
      data: [
        { type: "booking_messages", granted: true },
        { type: "marketing_messages", granted: false },
      ],
    });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "marketing_consent_missing" }),
    );
    expect(summary.skipped).toBe(1);
  });

  it("retries with exponential backoff and dead-letters after the budget", async () => {
    setup();
    const notifier = createNotifier({
      send: vi.fn(async () => ({
        status: "failed" as const,
        error: "provider down",
        retryable: true,
      })),
    });

    // Attempt 1 -> retry in 1 minute.
    await run(notifier);
    expect(workerData.markOutboxRetry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "outbox-1",
        scheduledAtIso: "2026-12-16T10:01:00.000Z",
        error: "provider down",
      }),
    );

    // Attempt 2 -> retry in 2 minutes.
    workerData.claimOutboxBatch.mockResolvedValue({
      status: "ok",
      data: [{ ...ROW, attempts: 2 }],
    });
    await run(notifier);
    expect(workerData.markOutboxRetry).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduledAtIso: "2026-12-16T10:02:00.000Z" }),
    );

    // Attempt 3 = max_attempts -> dead letter + SMS fallback state.
    workerData.claimOutboxBatch.mockResolvedValue({
      status: "ok",
      data: [{ ...ROW, attempts: 3 }],
    });
    const { summary } = await run(notifier);

    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: "outbox-1", error: "provider down" }),
    );
    expect(workerData.insertOutboxDeliveryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "fallback", status: "deferred" }),
    );
    expect(summary.failed).toBe(1);
    expect(notifier.send).toHaveBeenCalledTimes(3);
  });

  it("honours a total budget of 4: attempt 3 retries, attempt 4 dead-letters (SPEC §8)", async () => {
    setup({ row: { attempts: 3, maxAttempts: 4 } });
    const notifier = createNotifier({
      send: vi.fn(async () => ({
        status: "failed" as const,
        error: "provider down",
        retryable: true,
      })),
    });

    // Attempt 3 of 4: one retry remains (the third retry of §8).
    const third = await run(notifier);
    expect(workerData.markOutboxRetry).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledAtIso: "2026-12-16T10:04:00.000Z" }),
    );
    expect(third.summary.retried).toBe(1);
    expect(workerData.markOutboxFailed).not.toHaveBeenCalled();

    // Attempt 4 of 4: budget spent.
    workerData.claimOutboxBatch.mockResolvedValue({
      status: "ok",
      data: [{ ...ROW, attempts: 4, maxAttempts: 4 }],
    });
    const fourth = await run(notifier);

    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: "outbox-1", error: "provider down" }),
    );
    expect(fourth.summary.failed).toBe(1);
  });

  it("records that the SMS fallback is not configured when no adapter exists", async () => {
    setup();
    const notifier = createNotifier({
      channels: ["whatsapp"],
      send: vi.fn(async () => ({
        status: "failed" as const,
        error: "rejected",
        retryable: false,
      })),
    });

    await run(notifier);

    expect(workerData.markOutboxFailed).toHaveBeenCalledTimes(1);
    expect(workerData.insertOutboxDeliveryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "fallback",
        status: "not_configured",
        error: "SMS fallback is not configured.",
      }),
    );
  });

  it("never retries an uncertain outcome", async () => {
    setup();
    const notifier = createNotifier({
      send: vi.fn(async () => ({ status: "uncertain" as const, error: "timeout" })),
    });

    const { summary } = await run(notifier);

    expect(workerData.markOutboxRetry).not.toHaveBeenCalled();
    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error: "send_outcome_unknown: timeout" }),
    );
    expect(summary.failed).toBe(1);
  });

  it("never double-sends when two workers claim the same row", async () => {
    setup();
    workerData.markOutboxSendStarted
      .mockResolvedValueOnce({ status: "ok", data: true })
      .mockResolvedValueOnce({ status: "ok", data: false });
    const notifier = createNotifier();

    const [first, second] = await Promise.all([
      runOutboxWorker({ now: NOW, workerId: "worker-1", notifier }),
      runOutboxWorker({ now: NOW, workerId: "worker-2", notifier }),
    ]);

    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(first.status === "ok" && first.data.sent).toBe(1);
    expect(second.status === "ok" && second.data.sent).toBe(0);
  });

  it("does not resend after a crash between the send and the status write", async () => {
    setup();
    workerData.markOutboxSent.mockResolvedValue({ status: "error" });
    const notifier = createNotifier();

    const { summary } = await run(notifier);
    expect(summary.sent).toBe(1);
    expect(notifier.send).toHaveBeenCalledTimes(1);

    // Next run: the row's lease expired with send_started_at set.
    workerData.claimOutboxBatch.mockResolvedValue({ status: "ok", data: [] });
    workerData.listStaleOutboxLeases.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "outbox-1",
          lockedBy: WORKER,
          attempts: 1,
          maxAttempts: 4,
          sendStartedAt: "T1",
          payload: { calendar_line: "Add to calendar: https://example.test/x?token=raw-secret" },
        },
      ],
    });
    workerData.failStaleOutboxLease.mockResolvedValue({ status: "ok", data: true });

    const second = await run(notifier);

    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(workerData.failStaleOutboxLease).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "outbox-1",
        sendStarted: true,
        // Terminal stale-lease dead-letter: payload scrubbed, token not retained.
        payload: { calendar_line: "" },
      }),
    );
    expect(second.summary.failed).toBe(1);
  });

  it("requeues a lease that expired before any send started", async () => {
    setup();
    workerData.claimOutboxBatch.mockResolvedValue({ status: "ok", data: [] });
    workerData.listStaleOutboxLeases.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "outbox-2",
          lockedBy: "worker-old",
          attempts: 1,
          maxAttempts: 3,
          sendStartedAt: null,
        },
      ],
    });
    workerData.requeueStaleOutboxLease.mockResolvedValue({ status: "ok", data: true });

    const { summary } = await run();

    expect(workerData.requeueStaleOutboxLease).toHaveBeenCalledWith(
      expect.objectContaining({ id: "outbox-2", lockedBy: "worker-old" }),
    );
    expect(summary.recovered).toBe(1);
  });

  it("dead-letters an exhausted lease that never sent", async () => {
    setup();
    workerData.claimOutboxBatch.mockResolvedValue({ status: "ok", data: [] });
    workerData.listStaleOutboxLeases.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "outbox-3",
          lockedBy: "worker-old",
          attempts: 3,
          maxAttempts: 3,
          sendStartedAt: null,
        },
      ],
    });
    workerData.failStaleOutboxLease.mockResolvedValue({ status: "ok", data: true });

    const { summary } = await run();

    expect(workerData.failStaleOutboxLease).toHaveBeenCalledWith(
      expect.objectContaining({ id: "outbox-3", sendStarted: false }),
    );
    expect(summary.failed).toBe(1);
  });

  it("dead-letters an unrenderable template instead of sending a broken message", async () => {
    setup();
    workerData.findOutboxTemplate.mockResolvedValue({
      status: "ok",
      data: { ...TEMPLATE, body: "Hi {{customer_name}}, {{unknown_variable}}." },
    });

    const { notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxFailed).toHaveBeenCalledWith(
      expect.objectContaining({ error: "template_variables_missing: unknown_variable" }),
    );
  });

  it("answers 503 when the claim fails", async () => {
    setup();
    workerData.claimOutboxBatch.mockResolvedValue({ status: "error" });

    const result = await runOutboxWorker({
      now: NOW,
      workerId: WORKER,
      notifier: createNotifier(),
    });

    expect(result).toEqual({
      status: "error",
      error: expect.objectContaining({ code: "AUTOMATION_UNAVAILABLE", status: 503 }),
    });
  });
});

describe("buildTemplateVariables", () => {
  it("keeps payload values and fills row-derived aliases", () => {
    expect(
      buildTemplateVariables({
        payload: { customer_name: "From payload", amountPaise: 12345, refund_id: "refund-1" },
        customerName: "Asha",
        appointmentStartsAt: "2026-12-17T10:00:00.000Z",
        timeZone: "Asia/Kolkata",
      }),
    ).toEqual({
      customer_name: "From payload",
      amountPaise: 12345,
      refund_id: "refund-1",
      amount: "₹123.45",
      appointment_time: "Thu 17 Dec at 3:30 PM",
    });
  });

  it("adds nothing it cannot derive", () => {
    expect(
      buildTemplateVariables({
        payload: {},
        customerName: "Asha",
        appointmentStartsAt: null,
        timeZone: "Asia/Kolkata",
      }),
    ).toEqual({ customer_name: "Asha" });
  });
});

describe("runOutboxWorker: booking lifecycle rows (T3)", () => {
  const BARBER_TEMPLATE = {
    id: "template-barber",
    code: "a4_barber_change",
    name: "A4 change notice (barber)",
    channel: "whatsapp",
    language: "en",
    body: "Hi {{staff_name}}, {{change_summary}} Customer: {{customer_name}}.",
    variables: ["staff_name", "change_summary", "customer_name"],
    providerTemplateName: null,
    isActive: true,
  };

  function useBarberRule() {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: {
        id: "rule-barber",
        code: "a4_barber_change",
        name: "A4 barber",
        triggerEvent: "appointment.changed",
        channel: "whatsapp",
        templateId: "template-barber",
        timingOffsetMinutes: 0,
        isEnabled: true,
      },
    });
    workerData.findOutboxTemplate.mockResolvedValue({ status: "ok", data: BARBER_TEMPLATE });
  }

  it("sends the barber change notice after a cancel without customer consent", async () => {
    setup({
      row: {
        dedupeKey: "a4_barber_change:appointment-1:cancelled",
        customerId: null,
        recipient: "+919100000003",
        payload: {
          startsAt: "2026-12-17T10:00:00.000Z",
          staff_name: "Barber A",
          change_summary: "Asha's booking was cancelled.",
          customer_name: "Asha",
        },
      },
    });
    useBarberRule();
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "cancelled", startsAt: "2026-12-17T10:00:00.000Z" },
    });

    const { summary, notifier } = await run();

    expect(customerData.listConsents).not.toHaveBeenCalled();
    expect(notifier.send).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: "+919100000003",
        body: "Hi Barber A, Asha's booking was cancelled. Customer: Asha.",
      }),
    );
    expect(summary.sent).toBe(1);
  });

  it("skips a reminder queued for a start that has since moved", async () => {
    setup({
      row: {
        dedupeKey: "a2_day_before_reminder:appointment-1:100",
        payload: { startsAt: "2026-12-17T10:00:00.000Z" },
      },
    });
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "confirmed", startsAt: "2026-12-17T12:00:00.000Z" },
    });

    const { summary, notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "appointment_rescheduled" }),
    );
    expect(summary.skipped).toBe(1);
  });

  it("compares start instants, not their string form", async () => {
    setup({
      row: {
        dedupeKey: "a2_day_before_reminder:appointment-1:100",
        payload: { startsAt: "2026-12-17T10:00:00.000Z", amountPaise: 10000 },
      },
    });
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "confirmed", startsAt: "2026-12-17T10:00:00+00:00" },
    });

    const { summary } = await run();

    expect(summary.sent).toBe(1);
  });

  it("still refuses a cancelled appointment for a confirmation row", async () => {
    setup({
      row: { dedupeKey: "a1_booking_confirmation:appointment-1" },
    });
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "cancelled", startsAt: "2026-12-17T10:00:00.000Z" },
    });

    const { notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "appointment_cancelled" }),
    );
  });

  it("never sends a reminder for a cancelled appointment", async () => {
    setup({
      row: {
        dedupeKey: "a2_day_before_reminder:appointment-1:100",
        payload: { startsAt: "2026-12-17T10:00:00.000Z" },
      },
    });
    workerData.findOutboxAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "appointment-1", status: "cancelled", startsAt: "2026-12-17T10:00:00.000Z" },
    });

    const { notifier } = await run();

    expect(notifier.send).not.toHaveBeenCalled();
    expect(workerData.markOutboxSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "appointment_cancelled" }),
    );
  });
});
