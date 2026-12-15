import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import MyBookingsPage, { metadata } from "./page";

describe("My bookings page", () => {
  it("renders one h1 and the sign-in heading", () => {
    render(<MyBookingsPage />);

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("myBookings.title"));
    expect(
      screen.getByRole("heading", { level: 2, name: t("myBookings.signIn.heading") }),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("myBookings.meta.title"));
    expect(metadata.description).toBe(t("myBookings.meta.description"));
    expect(metadata.alternates?.canonical).toBe("/my-bookings");
  });
});
