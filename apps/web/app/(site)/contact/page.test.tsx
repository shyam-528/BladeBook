import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import ContactPage, { metadata } from "./page";

describe("Contact page", () => {
  it("renders exactly one h1 with the page title", () => {
    render(<ContactPage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("contact.page.title"));
  });

  it("links call, WhatsApp and directions to the real destinations", () => {
    render(<ContactPage />);

    expect(screen.getByRole("link", { name: t("contact.actions.call") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.getByRole("link", { name: t("contact.actions.whatsapp") })).toHaveAttribute(
      "href",
      "https://wa.me/919538329732",
    );
    expect(screen.getByRole("link", { name: t("contact.actions.directions") })).toHaveAttribute(
      "href",
      expect.stringContaining("https://www.google.com/maps/search/"),
    );
  });

  it("shows the verified address, hours and Tuesday closure", () => {
    render(<ContactPage />);

    expect(screen.getByText("CNR School opposite, Walajapet, Ranipet")).toBeInTheDocument();
    expect(screen.getByText("7:00 AM to 8:00 PM")).toBeInTheDocument();
    expect(screen.getByText("Tuesday")).toBeInTheDocument();
    expect(screen.getByText(t("contact.hours.closed"))).toBeInTheDocument();
  });

  it("is honest about the channels that are still missing", () => {
    render(<ContactPage />);

    expect(screen.getByText(t("contact.channels.missing"))).toBeInTheDocument();
  });

  it("links all four policy pages", () => {
    render(<ContactPage />);

    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute(
      "href",
      "/policies/privacy",
    );
    expect(screen.getByRole("link", { name: "Cancellation policy" })).toHaveAttribute(
      "href",
      "/policies/cancellation",
    );
    expect(screen.getByRole("link", { name: "Refund policy" })).toHaveAttribute(
      "href",
      "/policies/refund",
    );
    expect(screen.getByRole("link", { name: "Terms of service" })).toHaveAttribute(
      "href",
      "/policies/terms",
    );
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("contact.meta.title"));
    expect(metadata.description).toBe(t("contact.meta.description"));
    expect(metadata.title).not.toBe(t("home.meta.title"));
  });
});
