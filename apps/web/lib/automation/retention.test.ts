import { describe, expect, it } from "vitest";

import {
  isFestivalToday,
  isLowRating,
  parseFestivalGreeting,
  parseMessageUrl,
  parsePositiveDays,
  parseSettingText,
  thankYouWindow,
  winBackExpiryDate,
} from "./retention";

const KOLKATA = "Asia/Kolkata";
/** 17 Dec 2026, 10:00 UTC = 3:30 PM in Kolkata. */
const NOW = new Date("2026-12-17T10:00:00.000Z");

describe("thankYouWindow (A15)", () => {
  it("is due exactly 2 h after completion, not a minute earlier", () => {
    const window = thankYouWindow(NOW);

    expect(window.toIso).toBe("2026-12-17T08:00:00.000Z");
    expect(window.fromIso).toBe("2026-12-16T08:00:00.000Z");

    const exactlyTwoHours = "2026-12-17T08:00:00.000Z";
    const oneMinuteShort = "2026-12-17T08:01:00.000Z";

    // The SQL window is inclusive on both ends.
    expect(Date.parse(exactlyTwoHours) <= Date.parse(window.toIso)).toBe(true);
    expect(Date.parse(oneMinuteShort) <= Date.parse(window.toIso)).toBe(false);
  });

  it("keeps a bounded catch-up so an old visit is not asked as if fresh", () => {
    const window = thankYouWindow(NOW);

    expect(Date.parse(window.toIso) - Date.parse(window.fromIso)).toBe(24 * 3_600_000);
  });

  it("follows the owner-edited delay", () => {
    expect(thankYouWindow(NOW, 60).toIso).toBe("2026-12-17T09:00:00.000Z");
  });
});

describe("isLowRating (A16)", () => {
  it("alerts on 1-3 of 5 only", () => {
    for (const rating of [1, 2, 3]) {
      expect(isLowRating(rating), String(rating)).toBe(true);
    }

    for (const rating of [4, 5, 0, 6, 2.5, Number.NaN]) {
      expect(isLowRating(rating), String(rating)).toBe(false);
    }
  });
});

describe("isFestivalToday (A19)", () => {
  it("matches the shop-local date, not the UTC date", () => {
    // 20:00 UTC on 13 Jan is already 14 Jan in Kolkata.
    const eveningUtc = new Date("2027-01-13T20:00:00.000Z");

    expect(isFestivalToday("2027-01-14", eveningUtc, KOLKATA)).toBe(true);
    expect(isFestivalToday("2027-01-13", eveningUtc, KOLKATA)).toBe(false);
  });

  it("never matches an empty or malformed date", () => {
    expect(isFestivalToday("", NOW, KOLKATA)).toBe(false);
    expect(isFestivalToday("14 Jan", NOW, KOLKATA)).toBe(false);
  });
});

describe("winBackExpiryDate (A18)", () => {
  it("uses the coupon's own expiry when it has one", () => {
    expect(
      winBackExpiryDate({
        couponValidUntil: "2027-01-01T00:00:00.000Z",
        now: NOW,
        days: 14,
        timeZone: KOLKATA,
      }),
    ).toBe("2027-01-01");
  });

  it("falls back to the configured offer days", () => {
    expect(
      winBackExpiryDate({ couponValidUntil: null, now: NOW, days: 14, timeZone: KOLKATA }),
    ).toBe("2026-12-31");
  });
});

describe("setting parsers", () => {
  it("accepts only http(s) message URLs", () => {
    expect(parseMessageUrl("https://g.page/r/example/review")).toBe(
      "https://g.page/r/example/review",
    );
    expect(parseMessageUrl("http://example.test/review")).toBe("http://example.test/review");
    expect(parseMessageUrl("javascript:alert(1)")).toBeNull();
    expect(parseMessageUrl("not a url")).toBeNull();
    expect(parseMessageUrl("")).toBeNull();
    expect(parseMessageUrl(null)).toBeNull();
  });

  it("validates the festival greeting instead of trusting stored JSON", () => {
    expect(
      parseFestivalGreeting({ date: "2027-01-14", name: "Pongal", coupon_code: "PONGAL" }),
    ).toEqual({ date: "2027-01-14", name: "Pongal", couponCode: "PONGAL" });
    expect(parseFestivalGreeting({ date: "14 Jan", name: "Pongal" })).toEqual({
      date: "",
      name: "Pongal",
      couponCode: "",
    });
    expect(parseFestivalGreeting(null)).toEqual({ date: "", name: "", couponCode: "" });
    expect(parseFestivalGreeting("Pongal")).toEqual({ date: "", name: "", couponCode: "" });
  });

  it("clamps day counts and trims text", () => {
    expect(parsePositiveDays(21, 14)).toBe(21);
    expect(parsePositiveDays(0, 14)).toBe(14);
    expect(parsePositiveDays("30", 14)).toBe(14);
    expect(parsePositiveDays(10_000, 14)).toBe(365);
    expect(parseSettingText("  SAVE10  ", 40)).toBe("SAVE10");
    expect(parseSettingText(12, 40)).toBe("");
  });
});
