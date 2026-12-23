// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const retentionData = vi.hoisted(() => ({
  findAppointmentByFeedbackTokenHash: vi.fn(),
  findFeedbackForAppointment: vi.fn(),
  insertFeedback: vi.fn(),
  readRetentionSettingValues: vi.fn(),
}));

vi.mock("@/lib/data/retention", () => retentionData);

const bookingData = vi.hoisted(() => ({
  findCustomerById: vi.fn(),
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const automationData = vi.hoisted(() => ({ listDeskContacts: vi.fn() }));

vi.mock("@/lib/data/automation", () => automationData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

import { getFeedbackPage, submitFeedback } from "./feedback";
import { hashFeedbackToken } from "./feedback-token";

/**
 * Private feedback (A15/A16), Phase 7 T3.
 *
 * Fake clock via an injected `now`; the database is mocked. The assertions
 * cover the token path (only the digest is looked up), the 1-5 rating, the
 * one-row-per-visit idempotency and the "low rating alerts the owner once,
 * high rating never does" rule.
 */

const NOW = new Date("2026-12-17T10:00:00.000Z");
const APPOINTMENT_ID = "e7000000-0000-4000-8000-000000000101";
const CUSTOMER_ID = "e7000000-0000-4000-8000-000000000001";
const OWNER_ID = "e7000000-0000-4000-8000-000000000011";
/** A well-formed 32-char URL-safe token. */
const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const TOKEN_HASH = hashFeedbackToken(TOKEN);

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: APPOINTMENT_ID,
    customerId: CUSTOMER_ID,
    status: "completed",
    startsAt: "2026-12-16T04:30:00.000Z",
    completedAt: "2026-12-16T05:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  retentionData.findAppointmentByFeedbackTokenHash.mockResolvedValue({
    status: "ok",
    data: appointment(),
  });
  retentionData.findFeedbackForAppointment.mockResolvedValue({ status: "ok", data: null });
  retentionData.insertFeedback.mockResolvedValue({
    status: "ok",
    data: { feedback: { id: "feedback-1", rating: 5, comment: null }, inserted: true },
  });
  retentionData.readRetentionSettingValues.mockResolvedValue({
    status: "ok",
    data: new Map<string, unknown>([["google_review_url", "https://g.page/r/example/review"]]),
  });
  bookingData.findCustomerById.mockResolvedValue({
    status: "ok",
    data: {
      id: CUSTOMER_ID,
      fullName: "Asha Rao",
      mobile: "+919876543210",
      email: null,
      notes: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      authUserId: null,
      noShowCount: 0,
    },
  });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: undefined });
  automationData.listDeskContacts.mockResolvedValue({
    status: "ok",
    data: [
      {
        id: OWNER_ID,
        displayName: "Owner",
        mobile: "+919100000001",
        email: null,
        roleCode: "owner",
      },
    ],
  });
  outboxData.findAutomationRuleByCode.mockResolvedValue({
    status: "ok",
    data: {
      id: "rule-a16",
      code: "a16_complaint_alert",
      name: "A16 complaint alert",
      triggerEvent: "feedback.low_rating",
      channel: "whatsapp",
      templateId: "template-a16",
      timingOffsetMinutes: 0,
      isEnabled: true,
    },
  });
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  templatesData.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });
});

describe("getFeedbackPage", () => {
  it("rejects a malformed token without touching the database", async () => {
    const result = await getFeedbackPage("short");

    expect(result).toMatchObject({ status: "error", error: { code: "FEEDBACK_LINK_INVALID" } });
    expect(retentionData.findAppointmentByFeedbackTokenHash).not.toHaveBeenCalled();
  });

  it("looks the token up by its digest, never the raw value", async () => {
    await getFeedbackPage(TOKEN);

    expect(retentionData.findAppointmentByFeedbackTokenHash).toHaveBeenCalledWith(TOKEN_HASH);
  });

  it("treats an unknown token and a non-completed visit the same", async () => {
    retentionData.findAppointmentByFeedbackTokenHash.mockResolvedValue({
      status: "ok",
      data: null,
    });

    await expect(getFeedbackPage(TOKEN)).resolves.toMatchObject({
      status: "error",
      error: { code: "FEEDBACK_LINK_INVALID" },
    });

    retentionData.findAppointmentByFeedbackTokenHash.mockResolvedValue({
      status: "ok",
      data: appointment({ status: "cancelled" }),
    });

    await expect(getFeedbackPage(TOKEN)).resolves.toMatchObject({
      status: "error",
      error: { code: "FEEDBACK_LINK_INVALID" },
    });
  });

  it("returns a first-name greeting, the visit date and the shared review link", async () => {
    const result = await getFeedbackPage(TOKEN);

    expect(result).toMatchObject({
      status: "ok",
      data: {
        appointmentId: APPOINTMENT_ID,
        firstName: "Asha",
        visitDate: "Wednesday, 16 December 2026",
        alreadySubmitted: false,
        googleReviewUrl: "https://g.page/r/example/review",
      },
    });
  });

  it("shows the already-submitted state instead of a second form", async () => {
    retentionData.findFeedbackForAppointment.mockResolvedValue({
      status: "ok",
      data: { id: "feedback-1", rating: 4, comment: null },
    });

    const result = await getFeedbackPage(TOKEN);

    expect(result).toMatchObject({ status: "ok", data: { alreadySubmitted: true } });
  });
});

describe("submitFeedback", () => {
  it("rejects a rating outside 1-5", async () => {
    for (const rating of [0, 6, 2.5, Number.NaN]) {
      await expect(submitFeedback({ token: TOKEN, rating }, NOW)).resolves.toMatchObject({
        status: "error",
        error: { code: "VALIDATION_ERROR" },
      });
    }

    expect(retentionData.insertFeedback).not.toHaveBeenCalled();
  });

  it("rejects a comment over the limit", async () => {
    await expect(
      submitFeedback({ token: TOKEN, rating: 5, comment: "x".repeat(501) }, NOW),
    ).resolves.toMatchObject({ status: "error", error: { code: "VALIDATION_ERROR" } });
  });

  it("stores the rating once and returns the thank-you state", async () => {
    const result = await submitFeedback({ token: TOKEN, rating: 5, comment: "  Great cut  " }, NOW);

    expect(retentionData.insertFeedback).toHaveBeenCalledWith({
      appointmentId: APPOINTMENT_ID,
      customerId: CUSTOMER_ID,
      rating: 5,
      comment: "Great cut",
    });
    expect(result).toMatchObject({
      status: "ok",
      data: { thankYou: true, alreadySubmitted: false },
    });
    // A good rating never alerts the owner.
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("alerts the owner once for a low rating, with no customer mobile", async () => {
    await submitFeedback({ token: TOKEN, rating: 2, comment: "Long wait" }, NOW);

    expect(outboxData.enqueueNotification).toHaveBeenCalledTimes(1);
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a16_complaint_alert:feedback-1:${OWNER_ID}`,
        customerId: null,
        messageKind: "utility",
        payload: {
          rating: "2",
          customer_name: "Asha Rao",
          comment_line: 'They wrote: "Long wait"',
        },
      }),
    );
  });

  it("treats a resubmit as already submitted and never re-alerts", async () => {
    retentionData.insertFeedback.mockResolvedValue({
      status: "ok",
      data: { feedback: { id: "feedback-1", rating: 2, comment: null }, inserted: false },
    });

    const result = await submitFeedback({ token: TOKEN, rating: 2 }, NOW);

    expect(result).toMatchObject({ status: "ok", data: { alreadySubmitted: true } });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("rejects an invalid token", async () => {
    retentionData.findAppointmentByFeedbackTokenHash.mockResolvedValue({
      status: "ok",
      data: null,
    });

    await expect(submitFeedback({ token: TOKEN, rating: 5 }, NOW)).resolves.toMatchObject({
      status: "error",
      error: { code: "FEEDBACK_LINK_INVALID", status: 404 },
    });
  });
});
