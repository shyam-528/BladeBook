import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MobileBottomBar } from "./mobile-bottom-bar";

const currentPath = vi.hoisted(() => ({ value: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => currentPath.value,
}));

beforeEach(() => {
  currentPath.value = "/";
});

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

  it("stays on the storefront pages", () => {
    currentPath.value = "/services";
    render(<MobileBottomBar />);

    expect(screen.getByRole("navigation", { name: "Quick actions" })).toBeInTheDocument();
  });

  it("hides during the booking flow, which has its own step bar", () => {
    currentPath.value = "/book";
    render(<MobileBottomBar />);

    expect(screen.queryByRole("navigation", { name: "Quick actions" })).not.toBeInTheDocument();
  });
});
