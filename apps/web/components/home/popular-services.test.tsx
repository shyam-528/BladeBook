import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { PopularServicesView } from "./popular-services";

const haircut = {
  id: "d0000000-0000-4000-8000-000000000021",
  slug: "haircut",
  name: "Haircut",
  description: null,
  category: null,
  pricePaise: 20000,
  durationMinutes: 30,
};

describe("Popular services", () => {
  it("renders service cards with the server price and no timings", () => {
    render(<PopularServicesView result={{ status: "ok", data: [haircut] }} />);

    expect(screen.getByRole("heading", { name: "Haircut" })).toBeInTheDocument();
    expect(screen.getByText("₹200")).toBeInTheDocument();
    expect(screen.queryByText(/30 min|Next opening|Checking openings/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: t("home.services.bookService", { service: "Haircut" }) }),
    ).toHaveAttribute("href", "/book?service=haircut");
    expect(screen.getByRole("link", { name: t("home.services.seeAll") })).toHaveAttribute(
      "href",
      "/services",
    );
  });

  it("shows the empty state with a call action when there are no services", () => {
    render(<PopularServicesView result={{ status: "ok", data: [] }} />);

    expect(
      screen.getByRole("heading", { name: t("home.services.emptyTitle") }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("site.actions.callShop") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.queryByRole("link", { name: t("home.services.seeAll") })).not.toBeInTheDocument();
  });

  it("shows a plain-language error state with a retry action", () => {
    render(<PopularServicesView result={{ status: "error" }} />);

    expect(
      screen.getByRole("heading", { name: t("home.services.errorTitle") }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("common.retry") })).toHaveAttribute("href", "/");
  });
});
