import { describe, expect, it } from "vitest";

import {
  automationCodeLabel,
  automationGroup,
  automationNumber,
  canManageAutomations,
  describeTimingOffset,
  hasLogFilters,
  isCriticalRule,
  isLogStatus,
  isMarketingRule,
  maskRecipient,
  parseAutomationGroup,
  parseLogFilters,
  ruleCodeFromDedupeKey,
  safeErrorCode,
  sampleTemplateValues,
  splitOffset,
  timingBoundsForRule,
} from "./automations";

describe("role matrix", () => {
  it("allows only the owner", () => {
    expect(canManageAutomations("owner")).toBe(true);
    expect(canManageAutomations("receptionist")).toBe(false);
    expect(canManageAutomations("barber")).toBe(false);
  });
});

describe("catalogue grouping", () => {
  it("reads the A number from a rule code", () => {
    expect(automationNumber("a1_booking_confirmation")).toBe(1);
    expect(automationNumber("a26_system_watch")).toBe(26);
    expect(automationNumber("demo_rule")).toBeNull();
    expect(automationNumber("a99_unknown")).toBeNull();
  });

  it("labels codes as A1-style names", () => {
    expect(automationCodeLabel("a2_day_before_reminder")).toBe("A2");
    expect(automationCodeLabel("demo_rule")).toBe("demo_rule");
  });

  it("groups by the SPEC sections", () => {
    expect(automationGroup("a1_booking_confirmation")).toBe("booking");
    expect(automationGroup("a11_whatsapp_bot")).toBe("booking");
    expect(automationGroup("a12_payment_receipt")).toBe("money");
    expect(automationGroup("a14_daily_cash_up")).toBe("money");
    expect(automationGroup("a15_review_request")).toBe("retention");
    expect(automationGroup("a21_referral")).toBe("retention");
    expect(automationGroup("a22_staff_schedule")).toBe("operations");
    expect(automationGroup("a26_system_watch")).toBe("operations");
    expect(automationGroup("demo_rule")).toBe("other");
  });

  it("validates the group query parameter", () => {
    expect(parseAutomationGroup("money")).toBe("money");
    expect(parseAutomationGroup(["failures", "booking"])).toBe("failures");
    expect(parseAutomationGroup("nonsense")).toBe("all");
    expect(parseAutomationGroup(undefined)).toBe("all");
  });

  it("marks marketing and critical rules", () => {
    expect(isMarketingRule("a15_review_request")).toBe(true);
    expect(isMarketingRule("a19_birthday")).toBe(true);
    expect(isMarketingRule("a20_loyalty")).toBe(false);
    expect(isMarketingRule("a16_complaint_alert")).toBe(false);
    expect(isCriticalRule("a1_booking_confirmation")).toBe(true);
    expect(isCriticalRule("a3_final_reminder")).toBe(true);
    expect(isCriticalRule("a4_booking_change")).toBe(false);
  });
});

describe("timing", () => {
  it("gives bounds only to timed rules", () => {
    expect(timingBoundsForRule("a2_day_before_reminder")).toEqual({ min: -10_080, max: -5 });
    expect(timingBoundsForRule("a3_final_reminder")).toEqual({ min: -10_080, max: -5 });
    expect(timingBoundsForRule("a7_late_alert")).toEqual({ min: 0, max: 120 });
    expect(timingBoundsForRule("a22_staff_schedule")).toEqual({ min: -240, max: -5 });
    expect(timingBoundsForRule("a1_booking_confirmation")).toBeNull();
    expect(timingBoundsForRule("demo_rule")).toBeNull();
  });

  it("describes before, after and on-event offsets", () => {
    expect(describeTimingOffset(null)).toEqual({ kind: "event" });
    expect(describeTimingOffset(0)).toEqual({ kind: "event" });
    expect(describeTimingOffset(-1440)).toEqual({ kind: "before", minutes: 1440 });
    expect(describeTimingOffset(10)).toEqual({ kind: "after", minutes: 10 });
  });

  it("splits minutes into the largest whole unit", () => {
    expect(splitOffset(1440)).toEqual({ value: 1, unit: "days" });
    expect(splitOffset(120)).toEqual({ value: 2, unit: "hours" });
    expect(splitOffset(90)).toEqual({ value: 90, unit: "minutes" });
    expect(splitOffset(0)).toEqual({ value: 0, unit: "minutes" });
  });
});

describe("delivery log helpers", () => {
  it("reads the rule code from a dedupe key", () => {
    expect(ruleCodeFromDedupeKey("a1_booking_confirmation:abc")).toBe("a1_booking_confirmation");
    expect(ruleCodeFromDedupeKey("a2_day_before_reminder:b1:2026-12-01")).toBe(
      "a2_day_before_reminder",
    );
    expect(ruleCodeFromDedupeKey("")).toBeNull();
  });

  it("masks mobiles and emails, never returning the raw value", () => {
    expect(maskRecipient("+919876543210")).toBe("+91 ••••• 3210");
    expect(maskRecipient("owner@example.com")).toBe("o•••@example.com");
    expect(maskRecipient("")).toBe("•••••");
    expect(maskRecipient("owner@example.com")).not.toContain("owner@");
  });

  it("normalises the log filters and drops unsafe values", () => {
    expect(
      parseLogFilters({
        rule: "a1_booking_confirmation",
        status: "failed",
        from: "2026-12-01",
        to: "2026-12-22",
      }),
    ).toEqual({
      rule: "a1_booking_confirmation",
      status: "failed",
      from: "2026-12-01",
      to: "2026-12-22",
    });

    expect(
      parseLogFilters({ rule: "a1%25", status: "bogus", from: "2026-02-31", to: "x" }),
    ).toEqual({ rule: "", status: "", from: "", to: "" });
    expect(parseLogFilters({ rule: ["a2_day_before_reminder", "a1"] }).rule).toBe(
      "a2_day_before_reminder",
    );
  });

  it("knows when filters are active", () => {
    expect(hasLogFilters({ rule: "", status: "", from: "", to: "" })).toBe(false);
    expect(hasLogFilters({ rule: "", status: "sent", from: "", to: "" })).toBe(true);
  });

  it("recognises the supported statuses", () => {
    expect(isLogStatus("sent")).toBe(true);
    expect(isLogStatus("delivered")).toBe(false);
  });

  it("keeps only a short code-like error token", () => {
    expect(safeErrorCode("channel_unavailable: recipient_invalid")).toBe("channel_unavailable");
    expect(safeErrorCode("Invalid parameter: recipient +919876543210")).toBe("Invalid");
    expect(safeErrorCode("{{manage_url}}")).toBeNull();
    expect(safeErrorCode(null)).toBeNull();
  });
});

describe("template preview samples", () => {
  it("uses clearly fake values and keeps unknown names bracketed", () => {
    const values = sampleTemplateValues(["customer_name", "amount", "mystery_field"]);

    expect(values.customer_name).toBe("Sample Customer");
    expect(values.amount).toBe("₹200.00");
    expect(values.mystery_field).toBe("[mystery_field]");
  });
});
