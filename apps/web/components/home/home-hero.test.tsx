import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { HomeHero } from "./home-hero";

describe("Home hero", () => {
  it("wraps in both directions, keeps one heading and supports direct navigation", () => {
    render(<HomeHero />);
    fireEvent.click(screen.getByRole("button", { name: t("display.previous") }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("display.finish"));
    fireEvent.keyDown(screen.getByRole("button", { name: t("display.next") }), {
      key: "ArrowRight",
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("home.hero.title"));
    const second = screen.getByRole("button", { name: t("display.slide", { number: 2 }) });
    fireEvent.click(second);
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("display.beard"));
    expect(screen.getByRole("link", { name: t("home.hero.bookCta") })).toHaveAttribute(
      "href",
      "/book",
    );
  });
  it("accepts a sideways swipe but ignores a vertical scroll", () => {
    render(<HomeHero />);
    const hero = screen.getByRole("region");
    for (const [x, y] of [
      [191, 15],
      [90, 194],
    ]) {
      fireEvent.touchStart(hero, { touches: [{ clientX: 200, clientY: 200 }] });
      fireEvent.touchEnd(hero, { changedTouches: [{ clientX: x, clientY: y }] });
    }
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("display.beard"));
  });
  it("renders one h1 with the shop pitch", () => {
    render(<HomeHero />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("home.hero.title"));
  });

  it("separates timed bookings from walk-ins", () => {
    render(<HomeHero />);

    expect(screen.getByRole("link", { name: t("home.hero.bookCta") })).toHaveAttribute(
      "href",
      "/book",
    );
    expect(screen.getByRole("link", { name: t("home.hero.queueCta") })).toHaveAttribute(
      "href",
      "/queue",
    );
  });

  it("shows verified hours", () => {
    render(<HomeHero />);

    expect(screen.getByText(t("home.hero.hours"))).toBeInTheDocument();
  });

  it("keeps campaign imagery decorative without claiming a shop photo", () => {
    const { container } = render(<HomeHero />);
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
    expect(screen.queryByText(/DEV PLACEHOLDER/)).not.toBeInTheDocument();
  });
});
