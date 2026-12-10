import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import ServicesPage, { metadata } from "./page";

describe("Services page", () => {
  it("renders exactly one h1 with the page title", () => {
    render(<ServicesPage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("services.page.title"));
  });

  it("renders the main landmark and the intro", () => {
    render(<ServicesPage />);

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(screen.getByText(t("services.page.intro"))).toBeInTheDocument();
  });

  it("announces the loading fallback while the catalogue streams", () => {
    render(<ServicesPage />);

    expect(screen.getByText(t("services.loading"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("services.meta.title"));
    expect(metadata.description).toBe(t("services.meta.description"));
    expect(metadata.title).not.toBe(t("home.meta.title"));
  });
});
