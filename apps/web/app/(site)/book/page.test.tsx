import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import BookPage, { metadata } from "./page";

describe("Book placeholder page", () => {
  it("explains that online booking is not live and offers the shop phone", () => {
    render(<BookPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Book a chair" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call the shop" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("site.book.meta.title"));
    expect(metadata.description).toBe(t("site.book.meta.description"));
    expect(metadata.alternates?.canonical).toBe("/book");
  });
});
