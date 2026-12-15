import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { t } from "@/lib/messages";
import BookPage, { metadata } from "./page";

// The server catalogue reads go through the service-role data layer, which is
// server-only and refuses to run in jsdom. The page shell and the streaming
// fallback are what this test checks; the flow itself is tested in
// components/booking/booking-flow.test.tsx with mocked fetch.
vi.mock("@/lib/server/catalogue", () => ({
  getServiceCatalogue: vi.fn(async () => ({
    status: "ok",
    data: { services: [], timeZone: "Asia/Kolkata" },
  })),
  getStaffCatalogue: vi.fn(async () => ({ status: "ok", data: { staff: [] } })),
}));

async function renderPage() {
  render(<BookPage params={Promise.resolve({})} searchParams={Promise.resolve({})} />);
}

describe("Book page", () => {
  it("renders one h1 and the booking intro", async () => {
    await renderPage();

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(t("booking.title"));
    expect(screen.getByText(t("booking.intro"))).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("announces the loading state while the catalogue streams", async () => {
    await renderPage();

    expect(screen.getByText(t("booking.loading"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("booking.meta.title"));
    expect(metadata.description).toBe(t("booking.meta.description"));
    expect(metadata.alternates?.canonical).toBe("/book");
  });
});
