import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import Home from "./page";

describe("Home page", () => {
  it("renders exactly one h1 with the shop name", () => {
    render(<Home />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("HoneyGlow");
  });

  it("shows the honest development placeholder instead of shop content", () => {
    render(<Home />);

    expect(screen.getByText(t("home.placeholder"))).toBeInTheDocument();
    expect(screen.getByText(t("home.intro"))).toBeInTheDocument();
  });

  it("links the real shop phone number", () => {
    render(<Home />);

    expect(screen.getByRole("link", { name: t("home.phoneDisplay") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });
});
