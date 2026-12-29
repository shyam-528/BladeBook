import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SiteFooter } from "./site-footer";

describe("Site footer", () => {
  it("shows the real shop contact facts", () => {
    render(<SiteFooter />);

    expect(screen.getByText("CNR School opposite, Walajapet, Ranipet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+91 95383 29732" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/919538329732",
    );
    expect(screen.getByText("Open 7:00 AM to 8:00 PM. Closed Tuesday.")).toBeInTheDocument();
  });

  it("links the storefront routes", () => {
    render(<SiteFooter />);

    const nav = screen.getByRole("navigation", { name: "Explore" });

    expect(within(nav).getByRole("link", { name: "Services" })).toHaveAttribute(
      "href",
      "/services",
    );
    expect(within(nav).getByRole("link", { name: "My bookings" })).toHaveAttribute(
      "href",
      "/my-bookings",
    );
    expect(within(nav).queryByRole("link", { name: "Barbers" })).not.toBeInTheDocument();
    expect(within(nav).getAllByRole("link")).toHaveLength(5);
  });

  it("links every policy route", () => {
    render(<SiteFooter />);

    const nav = screen.getByRole("navigation", { name: "Policies" });

    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/policies/privacy",
      "/policies/cancellation",
      "/policies/refund",
      "/policies/terms",
    ]);
  });
});
