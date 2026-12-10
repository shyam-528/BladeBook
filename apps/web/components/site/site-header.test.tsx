import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SiteHeader } from "./site-header";

describe("Site header", () => {
  it("links the shop name back home", () => {
    render(<SiteHeader nodeEnv="test" />);

    expect(screen.getByRole("link", { name: "HoneyGlow" })).toHaveAttribute("href", "/");
  });

  it("lists the main navigation routes in order", () => {
    render(<SiteHeader nodeEnv="test" />);

    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "Home",
      "Services",
      "Barbers",
      "Gallery",
      "Contact",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/services",
      "/barbers",
      "/gallery",
      "/contact",
    ]);
  });

  it("offers Book now to the booking route", () => {
    render(<SiteHeader nodeEnv="test" />);

    expect(screen.getByRole("link", { name: "Book now" })).toHaveAttribute("href", "/book");
  });

  it("shows the logo placeholder outside production only", () => {
    const { rerender } = render(<SiteHeader nodeEnv="development" />);

    expect(screen.getByText("[DEV PLACEHOLDER: logo]")).toBeInTheDocument();

    rerender(<SiteHeader nodeEnv="production" />);

    expect(screen.queryByText("[DEV PLACEHOLDER: logo]")).not.toBeInTheDocument();
  });
});
