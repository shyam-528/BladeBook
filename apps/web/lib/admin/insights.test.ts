import { describe, expect, it } from "vitest";

import {
  canViewInsights,
  DEFAULT_INSIGHTS_PRESET,
  isInsightsPreset,
  MAX_INSIGHTS_RANGE_DAYS,
  parseInsightsRange,
  presetHref,
  presetRange,
  rangeHref,
} from "./insights";

const TODAY = "2026-12-22";

describe("canViewInsights", () => {
  it("allows the owner only", () => {
    expect(canViewInsights("owner")).toBe(true);
    expect(canViewInsights("receptionist")).toBe(false);
    expect(canViewInsights("barber")).toBe(false);
  });
});

describe("isInsightsPreset", () => {
  it("accepts only the quick ranges", () => {
    expect(isInsightsPreset("7")).toBe(true);
    expect(isInsightsPreset("90")).toBe(true);
    expect(isInsightsPreset("5")).toBe(false);
    expect(isInsightsPreset(undefined)).toBe(false);
  });
});

describe("parseInsightsRange", () => {
  it("defaults to the last 7 days", () => {
    expect(parseInsightsRange({}, TODAY)).toEqual({
      from: "2026-12-16",
      to: TODAY,
      preset: DEFAULT_INSIGHTS_PRESET,
      problem: null,
    });
  });

  it("reads the 30 and 90 day presets", () => {
    expect(parseInsightsRange({ range: "30" }, TODAY)).toMatchObject({
      from: "2026-11-23",
      to: TODAY,
      preset: 30,
      problem: null,
    });
    expect(parseInsightsRange({ range: "90" }, TODAY)).toMatchObject({
      preset: 90,
      problem: null,
    });
  });

  it("falls back to 7 days for an unknown preset", () => {
    expect(parseInsightsRange({ range: "365" }, TODAY)).toMatchObject({
      preset: 7,
      problem: null,
    });
  });

  it("keeps a valid custom range", () => {
    expect(parseInsightsRange({ from: "2026-01-01", to: "2026-03-31" }, TODAY)).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
      preset: null,
      problem: null,
    });
  });

  it("reports a malformed or half-entered custom range and shows the default", () => {
    expect(parseInsightsRange({ from: "2026-02-30", to: "2026-03-01" }, TODAY)).toMatchObject({
      from: "2026-12-16",
      to: TODAY,
      preset: 7,
      problem: "invalid",
    });
    expect(parseInsightsRange({ from: "2026-12-01" }, TODAY).problem).toBe("invalid");
  });

  it("reports a reversed range", () => {
    expect(parseInsightsRange({ from: "2026-12-31", to: "2026-12-01" }, TODAY)).toMatchObject({
      preset: 7,
      problem: "order",
    });
  });

  it("reports a range longer than a year", () => {
    expect(parseInsightsRange({ from: "2025-01-01", to: "2026-12-22" }, TODAY)).toMatchObject({
      preset: 7,
      problem: "tooLong",
    });
    expect(parseInsightsRange({ from: "2026-01-01", to: "2026-12-31" }, TODAY).problem).toBeNull();
    expect(MAX_INSIGHTS_RANGE_DAYS).toBe(366);
  });

  it("takes the first value of a repeated query parameter", () => {
    expect(
      parseInsightsRange({ from: ["2026-12-01", "2026-11-01"], to: "2026-12-10" }, TODAY),
    ).toMatchObject({ from: "2026-12-01", to: "2026-12-10", problem: null });
  });
});

describe("range links", () => {
  it("builds preset and retry links", () => {
    expect(presetRange(7, TODAY)).toEqual({ from: "2026-12-16", to: TODAY });
    expect(presetHref(30)).toBe("/admin/insights?range=30");
    expect(rangeHref({ from: "2026-12-01", to: "2026-12-10" })).toBe(
      "/admin/insights?from=2026-12-01&to=2026-12-10",
    );
  });
});
