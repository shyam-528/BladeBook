import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { HomeHero } from "./home-hero";

describe("Home hero", () => {
  it("renders one h1 with the shop pitch", () => {
    render(<HomeHero nodeEnv="development" />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("home.hero.title"));
  });

  it("links both ways in to the booking route", () => {
    render(<HomeHero nodeEnv="development" />);

    expect(screen.getByRole("link", { name: t("home.hero.bookCta") })).toHaveAttribute(
      "href",
      "/book",
    );
    expect(screen.getByRole("link", { name: t("home.hero.queueCta") })).toHaveAttribute(
      "href",
      "/book",
    );
  });

  it("shows verified hours", () => {
    render(<HomeHero nodeEnv="development" />);

    expect(screen.getByText(t("home.hero.hours"))).toBeInTheDocument();
  });

  it("shows the photo placeholder outside production only", () => {
    const { rerender } = render(<HomeHero nodeEnv="development" />);

    expect(screen.getByText(t("home.hero.photoPlaceholder"))).toBeInTheDocument();

    rerender(<HomeHero nodeEnv="production" />);

    expect(screen.queryByText(t("home.hero.photoPlaceholder"))).not.toBeInTheDocument();
  });
});
