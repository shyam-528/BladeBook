import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HomeContent } from "@/components/home-content";
import { t } from "@/lib/messages";
import Home, { metadata } from "./page";

describe("Home page", () => {
  it("renders exactly one h1 with the hero title", () => {
    render(<Home />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("home.hero.title"));
  });

  it("renders the main landmark", () => {
    render(<Home />);

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("offers both ways in from the hero", () => {
    render(<Home />);

    expect(screen.getByRole("link", { name: t("home.hero.bookCta") })).toHaveAttribute(
      "href",
      "/book",
    );
    expect(screen.getByRole("link", { name: t("home.hero.queueCta") })).toHaveAttribute(
      "href",
      "/queue",
    );
  });

  it("announces the loading fallbacks while the data sections stream", () => {
    render(<Home />);

    expect(screen.getByText(t("home.services.loading"))).toBeInTheDocument();
    expect(screen.getByText(t("home.barbers.loading"))).toBeInTheDocument();
  });

  it("links the real shop phone number", () => {
    render(<Home />);

    expect(screen.getByRole("link", { name: t("home.findUs.call") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("home.meta.title"));
    expect(metadata.description).toBe(t("home.meta.description"));
  });

  it("publishes HairSalon structured data with the verified shop facts", () => {
    render(<Home />);

    const script = document.querySelector('script[type="application/ld+json"]');

    expect(script).not.toBeNull();

    const data = JSON.parse(script?.textContent ?? "{}");

    expect(data).toMatchObject({
      "@context": "https://schema.org",
      "@type": "HairSalon",
      name: "HoneyGlow",
      telephone: "+919538329732",
      address: {
        "@type": "PostalAddress",
        streetAddress: "CNR School opposite",
        addressLocality: "Walajapet",
        addressRegion: "Ranipet",
      },
    });
    expect(data.aggregateRating).toBeUndefined();
    expect(data.review).toBeUndefined();
    expect(data.priceRange).toBeUndefined();
  });

  it("shows the development placeholders outside production", () => {
    render(<HomeContent nodeEnv="development" />);

    expect(screen.getByText(t("home.hero.photoPlaceholder"))).toBeInTheDocument();
    expect(screen.getByText(t("home.gallery.placeholderNote"))).toBeInTheDocument();
    expect(screen.getByText(t("home.reviews.placeholder"))).toBeInTheDocument();
  });

  it("hides the development placeholders in production", () => {
    render(<HomeContent nodeEnv="production" />);

    expect(screen.queryByText(t("home.hero.photoPlaceholder"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("home.gallery.placeholderNote"))).not.toBeInTheDocument();
    expect(screen.queryByText(t("home.reviews.placeholder"))).not.toBeInTheDocument();
    expect(screen.getByText(t("home.hero.title"))).toBeInTheDocument();
  });

  it.each(["development", "production"])("keeps exactly one h1 in %s", (nodeEnv) => {
    render(<HomeContent nodeEnv={nodeEnv} />);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });
});
