import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import BarbersPage, { metadata } from "./page";

describe("Barbers page", () => {
  it("renders exactly one h1 with the page title", () => {
    render(<BarbersPage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("barbers.page.title"));
  });

  it("renders the main landmark and the intro", () => {
    render(<BarbersPage />);

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(screen.getByText(t("barbers.page.intro"))).toBeInTheDocument();
  });

  it("announces the loading fallback while the directory streams", () => {
    render(<BarbersPage />);

    expect(screen.getByText(t("barbers.loading"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("barbers.meta.title"));
    expect(metadata.description).toBe(t("barbers.meta.description"));
    expect(metadata.title).not.toBe(t("home.meta.title"));
    expect(metadata.title).not.toBe(t("services.meta.title"));
  });
});
