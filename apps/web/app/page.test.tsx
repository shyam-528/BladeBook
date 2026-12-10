import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HomeContent } from "@/components/home-content";
import { t } from "@/lib/messages";
import Home from "./page";

describe("Home page", () => {
  it("renders exactly one h1 with the shop name", () => {
    render(<Home />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("HoneyGlow");
  });

  it("renders the main landmark", () => {
    render(<Home />);

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("shows the honest development placeholder in development", () => {
    render(<HomeContent nodeEnv="development" />);

    expect(screen.getByText(t("home.placeholder"))).toBeInTheDocument();
    expect(screen.getByText(t("home.intro"))).toBeInTheDocument();
  });

  it("hides the development placeholder in production", () => {
    render(<HomeContent nodeEnv="production" />);

    expect(screen.queryByText(t("home.placeholder"))).not.toBeInTheDocument();
    expect(screen.getByText(t("home.intro"))).toBeInTheDocument();
  });

  it.each(["development", "production"])(
    "keeps exactly one h1 and the main landmark in %s",
    (nodeEnv) => {
      render(<HomeContent nodeEnv={nodeEnv} />);

      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    },
  );

  it("links the real shop phone number", () => {
    render(<Home />);

    expect(screen.getByRole("link", { name: t("home.phoneDisplay") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });
});
