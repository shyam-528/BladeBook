import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SiteHeader } from "./site-header";

describe("Site header", () => {
  it("links the shop name back home", () => {
    render(<SiteHeader />);

    expect(screen.getByRole("link", { name: "HoneyGlow Barber shop" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("lists the main navigation routes in order", () => {
    render(<SiteHeader />);

    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "Home",
      "Services",
      "Gallery",
      "Contact",
      "My bookings",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/services",
      "/gallery",
      "/contact",
      "/my-bookings",
    ]);
  });

  it("links to the shared sign-in page", () => {
    render(<SiteHeader />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("offers Book now to the booking route", () => {
    render(<SiteHeader />);

    expect(screen.getByRole("link", { name: "Book now" })).toHaveAttribute("href", "/book");
  });

  it("offers Tamil and a collapsed mobile menu", () => {
    render(<SiteHeader />);
    expect(screen.getByRole("button", { name: "தமிழ்" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Main" })).toHaveAttribute("aria-expanded", "false");
  });
});
