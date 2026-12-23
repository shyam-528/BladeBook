import { beforeEach, describe, expect, it, vi } from "vitest";

const retentionData = vi.hoisted(() => ({
  listFestivalCandidates: vi.fn(),
  listRetentionCandidates: vi.fn(),
  listThankYouCandidates: vi.fn(),
  readRetentionSettingValues: vi.fn(),
  storeFeedbackTokenHash: vi.fn(),
}));

vi.mock("@/lib/data/retention", () => retentionData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const automationData = vi.hoisted(() => ({
  listCustomerRecipients: vi.fn(),
  listDeskContacts: vi.fn(),
}));

vi.mock("@/lib/data/automation", () => automationData);

const bookingData = vi.hoisted(() => ({
  getBookingSettings: vi.fn(),
  insertAuditLog: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const templatesData = vi.hoisted(() => ({ findActiveTemplate: vi.fn() }));

vi.mock("@/lib/data/templates", () => templatesData);

const couponsData = vi.hoisted(() => ({ findCouponByCode: vi.fn() }));

vi.mock("@/lib/data/coupons", () => couponsData);

import {
  enqueueComplaintAlerts,
  rebookUrl,
  scanFestivalGreetings,
  scanRebookingNudges,
  scanRetentionAutomations,
  scanThankYouReviews,
  scanWinBacks,
  usableCoupon,
  type RetentionConfig,
} from "./retention";
import type { CouponRecord } from "@/lib/data/coupons";

/**
 * Fake-clock tests for the retention scans (A15-A19).
 *
 * The database and outbox are mocked; the clock is the injected NOW, so every
 * window boundary, dedupe key and message kind is asserted deterministically.
 * Consent, quiet hours and the cap are applied by the outbox worker and are
 * covered there (decideMessagePolicy); these tests assert that every
 * customer-facing retention row is queued as marketing so that path applies,
 * and that A19 never even selects an opted-out customer.
 */

/** 17 Dec 2026, 10:00 UTC = 3:30 PM in Kolkata. */
const NOW = new Date("2026-12-17T10:00:00.000Z");
const TODAY = "2026-12-17";
const CUSTOMER_ID = "e7000000-0000-4000-8000-000000000001";
const APPOINTMENT_ID = "e7000000-0000-4000-8000-000000000101";
const OWNER_ID = "e7000000-0000-4000-8000-000000000011";
const MOBILE = "+919876543210";

const CONFIG: RetentionConfig = {
  googleReviewUrl: "https://g.page/r/example/review",
  winBackCouponCode: "",
  winBackOfferDays: 14,
  festival: { date: "", name: "", couponCode: "" },
};

const COUPON: CouponRecord = {
  id: "coupon-1",
  code: "WELCOME10",
  description: "10% off your next visit",
  discountType: "percent",
  discountValue: 10,
  maxDiscountPaise: null,
  minOrderPaise: 0,
  validFrom: null,
  validUntil: "2027-01-01T00:00:00.000Z",
  maxRedemptions: null,
  redemptionCount: 0,
  isActive: true,
};

function rule(code: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `rule-${code}`,
    code,
    name: code,
    triggerEvent: "automation",
    channel: "whatsapp",
    templateId: `template-${code}`,
    timingOffsetMinutes: code === "a15_thank_you_review" ? 120 : 0,
    isEnabled: true,
    ...overrides,
  };
}

function retentionCandidate(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    lastAppointmentId: APPOINTMENT_ID,
    lastCompletedAt: "2026-11-20T10:00:00.000Z",
    staffId: null,
    staffName: "Barber A",
    serviceSlug: "haircut",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  outboxData.findAutomationRuleByCode.mockImplementation(async (code: string) => ({
    status: "ok",
    data: rule(code),
  }));
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  retentionData.listThankYouCandidates.mockResolvedValue({ status: "ok", data: [] });
  retentionData.listRetentionCandidates.mockResolvedValue({ status: "ok", data: [] });
  retentionData.listFestivalCandidates.mockResolvedValue({ status: "ok", data: [] });
  retentionData.storeFeedbackTokenHash.mockResolvedValue({ status: "ok", data: true });
  retentionData.readRetentionSettingValues.mockResolvedValue({
    status: "ok",
    data: new Map<string, unknown>([
      ["google_review_url", CONFIG.googleReviewUrl],
      ["win_back_coupon_code", ""],
      ["win_back_offer_days", 14],
      ["festival_greeting", { date: "", name: "", coupon_code: "" }],
    ]),
  });
  automationData.listCustomerRecipients.mockResolvedValue({
    status: "ok",
    data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: MOBILE }],
  });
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
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: undefined });
  templatesData.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });
  couponsData.findCouponByCode.mockResolvedValue({ status: "ok", data: null });
});

describe("scanThankYouReviews (A15)", () => {
  it("is due exactly 2 h after completion and queues one marketing message", async () => {
    retentionData.listThankYouCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { id: APPOINTMENT_ID, customerId: CUSTOMER_ID, completedAt: "2026-12-17T08:00:00.000Z" },
      ],
    });

    const summary = await scanThankYouReviews({ now: NOW, batchSize: 50, config: CONFIG });

    expect(retentionData.listThankYouCandidates).toHaveBeenCalledWith({
      fromIso: "2026-12-16T08:00:00.000Z",
      toIso: "2026-12-17T08:00:00.000Z",
      limit: 50,
    });

    // The random token is never stored raw: only its 64-hex digest.
    expect(retentionData.storeFeedbackTokenHash).toHaveBeenCalledWith(
      APPOINTMENT_ID,
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );

    const [sent] = outboxData.enqueueNotification.mock.calls[0] ?? [];

    expect(sent).toMatchObject({
      dedupeKey: `a15_thank_you_review:${APPOINTMENT_ID}`,
      customerId: CUSTOMER_ID,
      appointmentId: APPOINTMENT_ID,
      templateId: "template-a15_thank_you_review",
      channel: "whatsapp",
      recipient: MOBILE,
      messageKind: "marketing",
      payload: {
        feedback_url: expect.stringMatching(
          /^http:\/\/localhost:3000\/feedback\/[A-Za-z0-9_-]{32}$/,
        ),
        google_review_line: `Leave a Google review too: ${CONFIG.googleReviewUrl}`,
      },
    });
    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("leaves the Google line out when no review URL is configured - never invents one", async () => {
    retentionData.listThankYouCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { id: APPOINTMENT_ID, customerId: CUSTOMER_ID, completedAt: "2026-12-17T08:00:00.000Z" },
      ],
    });

    await scanThankYouReviews({
      now: NOW,
      batchSize: 50,
      config: { ...CONFIG, googleReviewUrl: null },
    });

    const [sent] = outboxData.enqueueNotification.mock.calls[0] ?? [];

    expect((sent as { payload: Record<string, unknown> }).payload.google_review_line).toBe("");
  });

  it("skips a customer with no mobile before storing a token", async () => {
    retentionData.listThankYouCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { id: APPOINTMENT_ID, customerId: CUSTOMER_ID, completedAt: "2026-12-17T08:00:00.000Z" },
      ],
    });
    automationData.listCustomerRecipients.mockResolvedValue({
      status: "ok",
      data: [{ id: CUSTOMER_ID, fullName: "Asha", mobile: "" }],
    });

    const summary = await scanThankYouReviews({ now: NOW, batchSize: 50, config: CONFIG });

    expect(summary).toMatchObject({ due: 1, enqueued: 0, skipped: 1 });
    expect(retentionData.storeFeedbackTokenHash).not.toHaveBeenCalled();
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("does not overwrite an existing token (no second link, no second row)", async () => {
    retentionData.listThankYouCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { id: APPOINTMENT_ID, customerId: CUSTOMER_ID, completedAt: "2026-12-17T08:00:00.000Z" },
      ],
    });
    retentionData.storeFeedbackTokenHash.mockResolvedValue({ status: "ok", data: false });

    const summary = await scanThankYouReviews({ now: NOW, batchSize: 50, config: CONFIG });

    expect(summary).toMatchObject({ skipped: 1, enqueued: 0 });
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("is idempotent: a repeat pass is a duplicate, never a second message", async () => {
    retentionData.listThankYouCandidates.mockResolvedValue({
      status: "ok",
      data: [
        { id: APPOINTMENT_ID, customerId: CUSTOMER_ID, completedAt: "2026-12-17T08:00:00.000Z" },
      ],
    });
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    const summary = await scanThankYouReviews({ now: NOW, batchSize: 50, config: CONFIG });

    expect(summary).toMatchObject({ enqueued: 0, duplicates: 1 });
  });

  it("sends nothing when the owner switched the rule off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule("a15_thank_you_review", { isEnabled: false }),
    });

    const summary = await scanThankYouReviews({ now: NOW, batchSize: 50, config: CONFIG });

    expect(summary).toMatchObject({ enabled: false, due: 0 });
    expect(retentionData.listThankYouCandidates).not.toHaveBeenCalled();
  });
});

describe("scanRebookingNudges (A17)", () => {
  it("at 21 days with nothing booked, queues one rebook link with the previous service", async () => {
    retentionData.listRetentionCandidates.mockResolvedValue({
      status: "ok",
      data: [retentionCandidate()],
    });

    const summary = await scanRebookingNudges({ now: NOW, batchSize: 50 });

    expect(retentionData.listRetentionCandidates).toHaveBeenCalledWith({
      rulePrefix: "a17_rebooking_nudge",
      minDays: 21,
      maxDays: 60,
      nowIso: NOW.toISOString(),
      limit: 50,
    });
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a17_rebooking_nudge:${CUSTOMER_ID}:${APPOINTMENT_ID}`,
        customerId: CUSTOMER_ID,
        appointmentId: APPOINTMENT_ID,
        messageKind: "marketing",
        payload: {
          staff_name: "Barber A",
          rebook_url: "http://localhost:3000/book?service=haircut",
        },
      }),
    );
    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("falls back to the booking flow when the previous service is unknown", async () => {
    retentionData.listRetentionCandidates.mockResolvedValue({
      status: "ok",
      data: [retentionCandidate({ serviceSlug: null, staffName: null })],
    });

    await scanRebookingNudges({ now: NOW, batchSize: 50 });

    const [sent] = outboxData.enqueueNotification.mock.calls[0] ?? [];

    expect((sent as { payload: Record<string, unknown> }).payload).toEqual({
      staff_name: "our team",
      rebook_url: "http://localhost:3000/book",
    });
  });

  it("is idempotent per customer and last visit", async () => {
    retentionData.listRetentionCandidates.mockResolvedValue({
      status: "ok",
      data: [retentionCandidate()],
    });
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    const summary = await scanRebookingNudges({ now: NOW, batchSize: 50 });

    expect(summary).toMatchObject({ enqueued: 0, duplicates: 1 });
  });

  it("builds the deep link from the service slug", () => {
    expect(rebookUrl("beard-trim")).toBe("http://localhost:3000/book?service=beard-trim");
    expect(rebookUrl(null)).toBe("http://localhost:3000/book");
  });
});

describe("scanWinBacks (A18)", () => {
  it("at 60 days queues an offer with the coupon and an expiry date", async () => {
    couponsData.findCouponByCode.mockResolvedValue({ status: "ok", data: COUPON });
    retentionData.listRetentionCandidates.mockResolvedValue({
      status: "ok",
      data: [retentionCandidate({ lastCompletedAt: "2026-10-18T10:00:00.000Z" })],
    });

    const summary = await scanWinBacks({
      now: NOW,
      batchSize: 50,
      config: { ...CONFIG, winBackCouponCode: "welcome10" },
    });

    expect(couponsData.findCouponByCode).toHaveBeenCalledWith("WELCOME10");
    expect(retentionData.listRetentionCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ rulePrefix: "a18_win_back", minDays: 60 }),
    );
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a18_win_back:${CUSTOMER_ID}:${APPOINTMENT_ID}`,
        messageKind: "marketing",
        payload: {
          offer_line: "Use code WELCOME10 by Friday, 1 January 2027.",
          rebook_url: "http://localhost:3000/book?service=haircut",
        },
      }),
    );
    expect(summary).toMatchObject({ enabled: true, due: 1, enqueued: 1 });
  });

  it("without a configured coupon it is still an offer with an expiry date, never a made-up discount", async () => {
    retentionData.listRetentionCandidates.mockResolvedValue({
      status: "ok",
      data: [retentionCandidate()],
    });

    await scanWinBacks({ now: NOW, batchSize: 50, config: CONFIG });

    const [sent] = outboxData.enqueueNotification.mock.calls[0] ?? [];

    expect((sent as { payload: Record<string, unknown> }).payload.offer_line).toBe(
      "Book again by Thursday, 31 December 2026 and we will keep a chair ready.",
    );
    expect(couponsData.findCouponByCode).not.toHaveBeenCalled();
  });

  it("ignores an expired or inactive coupon instead of offering it", () => {
    expect(usableCoupon({ ...COUPON, isActive: false }, NOW)).toBeNull();
    expect(usableCoupon({ ...COUPON, validUntil: "2026-12-01T00:00:00.000Z" }, NOW)).toBeNull();
    expect(usableCoupon({ ...COUPON, validFrom: "2027-02-01T00:00:00.000Z" }, NOW)).toBeNull();
    expect(usableCoupon(COUPON, NOW)).toBe(COUPON);
    expect(usableCoupon(null, NOW)).toBeNull();
  });
});

describe("scanFestivalGreetings (A19)", () => {
  const FESTIVAL_CONFIG: RetentionConfig = {
    ...CONFIG,
    festival: { date: TODAY, name: "Pongal", couponCode: "" },
  };

  it("sends on the festival date to opted-in candidates only", async () => {
    retentionData.listFestivalCandidates.mockResolvedValue({
      status: "ok",
      data: [{ customerId: CUSTOMER_ID, fullName: "Asha", mobile: MOBILE }],
    });

    const summary = await scanFestivalGreetings({
      now: NOW,
      batchSize: 50,
      config: FESTIVAL_CONFIG,
    });

    // The opted-in filter is the SQL query (granted marketing consent), not a
    // post-filter: an opted-out customer is never even a candidate.
    expect(retentionData.listFestivalCandidates).toHaveBeenCalledWith({
      dedupePrefix: `a19_festival_greeting:${TODAY}`,
      limit: 50,
    });
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a19_festival_greeting:${TODAY}:${CUSTOMER_ID}`,
        customerId: CUSTOMER_ID,
        messageKind: "marketing",
        recipient: MOBILE,
        payload: { festival_name: "Pongal", coupon_line: "" },
      }),
    );
    expect(summary).toMatchObject({ configured: true, due: 1, enqueued: 1 });
  });

  it("sends nothing on another date", async () => {
    const summary = await scanFestivalGreetings({
      now: NOW,
      batchSize: 50,
      config: { ...FESTIVAL_CONFIG, festival: { ...FESTIVAL_CONFIG.festival, date: "2027-01-14" } },
    });

    expect(summary).toMatchObject({ configured: true, due: 0 });
    expect(retentionData.listFestivalCandidates).not.toHaveBeenCalled();
  });

  it("sends nothing when no festival is configured (OWNER INPUT NEEDED)", async () => {
    const summary = await scanFestivalGreetings({ now: NOW, batchSize: 50, config: CONFIG });

    expect(summary).toMatchObject({ configured: false, due: 0 });
    expect(retentionData.listFestivalCandidates).not.toHaveBeenCalled();
  });

  it("adds a coupon line only for a real, usable coupon", async () => {
    retentionData.listFestivalCandidates.mockResolvedValue({
      status: "ok",
      data: [{ customerId: CUSTOMER_ID, fullName: "Asha", mobile: MOBILE }],
    });
    couponsData.findCouponByCode.mockResolvedValue({ status: "ok", data: COUPON });

    await scanFestivalGreetings({
      now: NOW,
      batchSize: 50,
      config: {
        ...FESTIVAL_CONFIG,
        festival: { ...FESTIVAL_CONFIG.festival, couponCode: "WELCOME10" },
      },
    });

    const [sent] = outboxData.enqueueNotification.mock.calls[0] ?? [];

    expect((sent as { payload: Record<string, unknown> }).payload.coupon_line).toBe(
      "A gift for you: use code WELCOME10 by Friday, 1 January 2027.",
    );
  });
});

describe("enqueueComplaintAlerts (A16)", () => {
  const INPUT = {
    feedbackId: "feedback-1",
    appointmentId: APPOINTMENT_ID,
    customerName: "Asha",
    rating: 2,
    comment: "The wait was long.",
    now: NOW,
  };

  it("alerts each desk contact with the rating, name and comment - no mobile", async () => {
    const outcomes = await enqueueComplaintAlerts(INPUT);

    expect(outcomes).toEqual(["enqueued"]);
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `a16_complaint_alert:feedback-1:${OWNER_ID}`,
        customerId: null,
        appointmentId: APPOINTMENT_ID,
        recipient: "+919100000001",
        messageKind: "utility",
        payload: {
          rating: "2",
          customer_name: "Asha",
          comment_line: 'They wrote: "The wait was long."',
        },
      }),
    );
  });

  it("is once per feedback and contact", async () => {
    outboxData.enqueueNotification.mockResolvedValue({
      status: "ok",
      data: { id: "outbox-1", inserted: false },
    });

    await expect(enqueueComplaintAlerts(INPUT)).resolves.toEqual(["duplicate"]);
  });

  it("sends nothing when the owner switched A16 off", async () => {
    outboxData.findAutomationRuleByCode.mockResolvedValue({
      status: "ok",
      data: rule("a16_complaint_alert", { isEnabled: false }),
    });

    await expect(enqueueComplaintAlerts(INPUT)).resolves.toEqual(["skipped"]);
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("skips a desk contact with no reachable address", async () => {
    automationData.listDeskContacts.mockResolvedValue({
      status: "ok",
      data: [{ id: OWNER_ID, displayName: "Owner", mobile: null, email: null, roleCode: "owner" }],
    });

    await expect(enqueueComplaintAlerts(INPUT)).resolves.toEqual(["skipped"]);
  });
});

describe("scanRetentionAutomations", () => {
  it("runs all four scans in one pass", async () => {
    const summary = await scanRetentionAutomations({ now: NOW });

    expect(retentionData.listThankYouCandidates).toHaveBeenCalledTimes(1);
    expect(retentionData.listRetentionCandidates).toHaveBeenCalledTimes(2); // A17 + A18
    expect(retentionData.listFestivalCandidates).not.toHaveBeenCalled(); // no festival configured
    expect(summary).toMatchObject({
      thankYou: { ruleCode: "a15_thank_you_review" },
      rebooking: { ruleCode: "a17_rebooking_nudge" },
      winBack: { ruleCode: "a18_win_back" },
      festival: { ruleCode: "a19_festival_greeting", configured: false },
    });
  });

  it("still runs the rebooking nudge when the settings read fails", async () => {
    retentionData.readRetentionSettingValues.mockResolvedValue({ status: "error" });

    const summary = await scanRetentionAutomations({ now: NOW });

    expect(retentionData.listRetentionCandidates).toHaveBeenCalledTimes(1); // A17 only
    expect(summary.thankYou.failed).toBe(1);
    expect(summary.winBack.failed).toBe(1);
    expect(summary.festival.failed).toBe(1);
    expect(summary.rebooking.ruleCode).toBe("a17_rebooking_nudge");
  });
});
