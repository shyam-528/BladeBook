import { describe, expect, it } from "vitest";

import { cn } from "./utils";

describe("cn", () => {
  it("keeps a text colour when a custom font size is merged", () => {
    const merged = cn("text-label", "text-primary-foreground", "text-body");

    expect(merged).toContain("text-primary-foreground");
    expect(merged).toContain("text-body");
  });

  it("still resolves conflicting font sizes and colours separately", () => {
    expect(cn("text-small", "text-body")).toBe("text-body");
    expect(cn("text-cream", "text-ink")).toBe("text-ink");
  });
});
