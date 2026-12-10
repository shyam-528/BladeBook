import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { FindUsSection } from "./find-us";
import { GalleryTeaser } from "./gallery-teaser";
import { ReviewsSection } from "./reviews";

describe("Gallery teaser", () => {
  it("shows three labelled placeholder tiles outside production", () => {
    render(<GalleryTeaser nodeEnv="development" />);

    expect(screen.getByRole("heading", { name: t("home.gallery.heading") })).toBeInTheDocument();
    expect(screen.getByText(t("home.gallery.placeholderTile", { number: 1 }))).toBeInTheDocument();
    expect(screen.getByText(t("home.gallery.placeholderTile", { number: 3 }))).toBeInTheDocument();
  });

  it("renders nothing in production", () => {
    const { container } = render(<GalleryTeaser nodeEnv="production" />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("Reviews", () => {
  it("shows an honest empty state without stars or counts outside production", () => {
    render(<ReviewsSection nodeEnv="development" />);

    expect(screen.getByRole("heading", { name: t("home.reviews.heading") })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t("home.reviews.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByText(t("home.reviews.placeholder"))).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("★");
    expect(document.body.textContent).not.toMatch(/\d\.\d/);
  });

  it("renders nothing in production", () => {
    const { container } = render(<ReviewsSection nodeEnv="production" />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("Find us", () => {
  it("shows the verified address, directions, hours and contact links", () => {
    render(<FindUsSection nodeEnv="development" />);

    expect(screen.getByText("CNR School opposite, Walajapet, Ranipet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("home.findUs.directions") })).toHaveAttribute(
      "href",
      expect.stringContaining("google.com/maps"),
    );
    expect(screen.getByText(t("home.findUs.hoursOpen"))).toBeInTheDocument();
    expect(screen.getByText(t("home.findUs.hoursClosed"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("home.findUs.call") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.getByRole("link", { name: t("home.findUs.whatsapp") })).toHaveAttribute(
      "href",
      "https://wa.me/919538329732",
    );
  });

  it("shows the map placeholder outside production only", () => {
    const { rerender } = render(<FindUsSection nodeEnv="development" />);

    expect(screen.getByText(t("home.findUs.mapPlaceholder"))).toBeInTheDocument();

    rerender(<FindUsSection nodeEnv="production" />);

    expect(screen.queryByText(t("home.findUs.mapPlaceholder"))).not.toBeInTheDocument();
  });
});
