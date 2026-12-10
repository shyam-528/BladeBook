import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MobileBottomBar } from "./mobile-bottom-bar";

describe("Mobile bottom bar", () => {
  it("offers Book, Call and Directions as labelled links", () => {
    render(<MobileBottomBar />);

    const nav = screen.getByRole("navigation", { name: "Quick actions" });

    expect(within(nav).getByRole("link", { name: "Book" })).toHaveAttribute("href", "/book");
    expect(within(nav).getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(within(nav).getByRole("link", { name: "Directions" })).toHaveAttribute(
      "href",
      expect.stringContaining("https://www.google.com/maps/search/"),
    );
    expect(within(nav).getAllByRole("link")).toHaveLength(3);
  });
});
