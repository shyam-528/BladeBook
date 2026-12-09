import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Badge } from "./badge";

describe("Badge", () => {
  it("renders text content with the default variant", () => {
    render(<Badge>Confirmed</Badge>);

    const badge = screen.getByText("Confirmed");

    expect(badge).toBeInTheDocument();
    expect(badge.className).toContain("bg-muted");
  });

  it("uses Ink text on a Brass badge (never Brass text on Cream)", () => {
    render(<Badge variant="brass">Held</Badge>);

    const badge = screen.getByText("Held");

    expect(badge.className).toContain("bg-brass");
    expect(badge.className).toContain("text-ink");
  });

  it("uses Cream text on an Oxblood badge", () => {
    render(<Badge variant="oxblood">No-show</Badge>);

    const badge = screen.getByText("No-show");

    expect(badge.className).toContain("bg-oxblood");
    expect(badge.className).toContain("text-cream");
  });
});
