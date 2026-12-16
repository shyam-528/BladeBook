import { describe, expect, it } from "vitest";
import { ruleCodeFromDedupeKey } from "./keys";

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
