import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import GalleryPage, { metadata } from "./page";

describe("Gallery page", () => {
  it("renders exactly one h1 with the page title", () => {
    render(<GalleryPage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("gallery.page.title"));
  });

  it("renders the main landmark, the intro and the consent note", () => {
    render(<GalleryPage />);

    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(screen.getByText(t("gallery.page.intro"))).toBeInTheDocument();
    expect(screen.getByText(t("gallery.page.consentNote"))).toBeInTheDocument();
  });

  it("announces the loading fallback while the photos stream", () => {
    render(<GalleryPage />);

    expect(screen.getByText(t("gallery.loading"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("gallery.meta.title"));
    expect(metadata.description).toBe(t("gallery.meta.description"));
    expect(metadata.title).not.toBe(t("home.meta.title"));
    expect(metadata.title).not.toBe(t("services.meta.title"));
    expect(metadata.title).not.toBe(t("barbers.meta.title"));
  });
});
