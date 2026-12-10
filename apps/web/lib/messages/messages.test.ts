import { describe, expect, it, vi } from "vitest";

import { en } from "./en";
import { t, translate, type MessageKey } from "./index";

describe("message catalogue", () => {
  it("returns a message by dotted key", () => {
    expect(t("home.hero.title")).toBe("Haircuts and beard trims.");
  });

  it("fills placeholder values", () => {
    expect(t("states.error.reference", { reference: "ABC-123" })).toBe("Reference: ABC-123");
  });

  it("keeps unknown placeholders untouched", () => {
    expect(translate(en, "states.error.reference", {})).toBe("Reference: {reference}");
  });

  it("falls back to the key for a missing message", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const missing = "home.missing" as unknown as MessageKey;

    expect(translate(en, missing)).toBe("home.missing");
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
  });
});
