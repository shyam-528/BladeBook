import { describe, expect, it } from "vitest";
import { bookingChangeKeyPart, epochSeconds, messageKeys, ruleCodeFromDedupeKey } from "./keys";

describe("ruleCodeFromDedupeKey", () => {
  it("reads the rule code prefix", () => {
    expect(ruleCodeFromDedupeKey("a12_payment_receipt:appointment-1:payment-1")).toBe(
      "a12_payment_receipt",
    );
    expect(ruleCodeFromDedupeKey("a2_reminder:none")).toBe("a2_reminder");
  });

  it("returns null for a key without a rule prefix", () => {
    expect(ruleCodeFromDedupeKey("not a rule:1")).toBeNull();
    expect(ruleCodeFromDedupeKey(":appointment")).toBeNull();
    expect(ruleCodeFromDedupeKey("")).toBeNull();
  });
});

describe("epochSeconds", () => {
  it("converts an instant to whole seconds", () => {
    expect(epochSeconds("2026-12-17T10:00:00.000Z")).toBe(1_797_501_600);
    expect(epochSeconds(new Date("2026-12-17T10:00:00.999Z"))).toBe(1_797_501_600);
  });

  it("returns null for an invalid instant", () => {
    expect(epochSeconds("not a date")).toBeNull();
  });
});

describe("messageKeys", () => {
  it("names one confirmation per appointment", () => {
    expect(messageKeys.bookingConfirmation("appointment-1")).toBe(
      "a1_booking_confirmation:appointment-1",
    );
  });

  it("includes the start instant in reminder keys, so a reschedule gets a new one", () => {
    const first = messageKeys.dayBeforeReminder("appointment-1", 1_000);
    const second = messageKeys.dayBeforeReminder("appointment-1", 2_000);

    expect(first).toBe("a2_day_before_reminder:appointment-1:1000");
    expect(second).not.toBe(first);
    expect(messageKeys.finalReminder("appointment-1", 1_000)).toBe(
      "a3_final_reminder:appointment-1:1000",
    );
  });

  it("keeps the customer and barber change notices apart", () => {
    expect(messageKeys.bookingChange("appointment-1", "cancelled")).toBe(
      "a4_booking_change:appointment-1:cancelled",
    );
    expect(messageKeys.barberChange("appointment-1", "cancelled")).toBe(
      "a4_barber_change:appointment-1:cancelled",
    );
  });

  it("names one A6 offer per freed slot and waitlist entry", () => {
    expect(messageKeys.waitlistOffer("hold-1", "waitlist-1")).toBe(
      "a6_waitlist_offer:hold-1:waitlist-1",
    );
    expect(messageKeys.waitlistOffer("hold-1", "waitlist-1")).toBe(
      messageKeys.waitlistOffer("hold-1", "waitlist-1"),
    );
    expect(messageKeys.waitlistOffer("hold-2", "waitlist-1")).not.toBe(
      messageKeys.waitlistOffer("hold-1", "waitlist-1"),
    );
  });

  it("names the A7 customer and desk alerts per appointment", () => {
    expect(messageKeys.lateAlert("appointment-1")).toBe("a7_late_alert:appointment-1");
    expect(messageKeys.lateDeskAlert("appointment-1", "owner-1")).toBe(
      "a7_late_desk_alert:appointment-1:owner-1",
    );
  });

  it("names one A9 message per queue entry and person ahead", () => {
    expect(messageKeys.queueNext("entry-1", "ahead-1")).toBe("a9_queue_next:entry-1:ahead-1");
    expect(messageKeys.queueNext("entry-1", "ahead-2")).not.toBe(
      messageKeys.queueNext("entry-1", "ahead-1"),
    );
  });

  it("names the A10 absence messages per appointment and absence", () => {
    expect(messageKeys.barberAbsence("appointment-1", "absence-1")).toBe(
      "a10_barber_absence:appointment-1:absence-1",
    );
    expect(messageKeys.barberAbsenceOwner("absence-1", "owner-1")).toBe(
      "a10_barber_absence_owner:absence-1:owner-1",
    );
  });

  it("names the A22 schedule once per staff and day", () => {
    expect(messageKeys.staffSchedule("staff-1", "2026-12-21")).toBe(
      "a22_staff_schedule:staff-1:2026-12-21",
    );
    expect(messageKeys.staffSchedule("staff-1", "2026-12-22")).not.toBe(
      messageKeys.staffSchedule("staff-1", "2026-12-21"),
    );
  });

  it("names the retention messages once per visit, feedback or festival", () => {
    expect(messageKeys.thankYouReview("appointment-1")).toBe(
      "a15_thank_you_review:appointment-1",
    );
    expect(messageKeys.complaintAlert("feedback-1", "owner-1")).toBe(
      "a16_complaint_alert:feedback-1:owner-1",
    );
    expect(messageKeys.rebookingNudge("customer-1", "appointment-1")).toBe(
      "a17_rebooking_nudge:customer-1:appointment-1",
    );
    // A new visit starts a new cycle; the same visit never nudges twice.
    expect(messageKeys.rebookingNudge("customer-1", "appointment-2")).not.toBe(
      messageKeys.rebookingNudge("customer-1", "appointment-1"),
    );
    expect(messageKeys.winBack("customer-1", "appointment-1")).toBe(
      "a18_win_back:customer-1:appointment-1",
    );
    expect(messageKeys.festivalGreeting("2027-01-14", "customer-1")).toBe(
      "a19_festival_greeting:2027-01-14:customer-1",
    );
    expect(messageKeys.festivalGreeting("2027-01-15", "customer-1")).not.toBe(
      messageKeys.festivalGreeting("2027-01-14", "customer-1"),
    );
  });

  it("names the operations reports once per day, week, alert episode and failure bucket", () => {
    expect(messageKeys.dailyCashUp("2026-12-17", "owner-1")).toBe(
      "a14_daily_cash_up:2026-12-17:owner-1",
    );
    expect(messageKeys.dailyCashUp("2026-12-18", "owner-1")).not.toBe(
      messageKeys.dailyCashUp("2026-12-17", "owner-1"),
    );
    expect(messageKeys.weeklyReport("2026-W51", "owner-1")).toBe(
      "a25_weekly_report:2026-W51:owner-1",
    );
    // A new low-stock episode has a new alert id; the same episode never repeats.
    expect(messageKeys.lowStock("product-1", "alert-1", "owner-1")).toBe(
      "a24_low_stock:product-1:alert-1:owner-1",
    );
    expect(messageKeys.lowStock("product-1", "alert-2", "owner-1")).not.toBe(
      messageKeys.lowStock("product-1", "alert-1", "owner-1"),
    );
    expect(messageKeys.systemWatch("outbox", "boom", "123", "developer")).toBe(
      "a26_system_watch:outbox:boom:123:developer",
    );
  });
});

describe("bookingChangeKeyPart", () => {
  const NOW = new Date("2026-12-17T10:00:00.000Z");

  it("identifies a reschedule by its new start", () => {
    expect(bookingChangeKeyPart("rescheduled", "2026-12-18T05:00:00.000Z", NOW)).toBe(
      "rescheduled:1797570000",
    );
    // The same target twice is the same notice.
    expect(bookingChangeKeyPart("rescheduled", "2026-12-18T05:00:00.000Z", NOW)).toBe(
      bookingChangeKeyPart("rescheduled", "2026-12-18T05:00:00.000Z", NOW),
    );
  });

  it("is once per appointment for a cancel", () => {
    expect(bookingChangeKeyPart("cancelled", "2026-12-18T05:00:00.000Z", NOW)).toBe("cancelled");
  });
});
