import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ServiceSummary } from "@/lib/data/catalogue";
import { t } from "@/lib/messages";
import { groupServicesByCategory, ServicesSkeleton, ServicesView } from "./services-list";

const haircut: ServiceSummary = {
  id: "d0000000-0000-4000-8000-000000000021",
  slug: "haircut",
  name: "Haircut",
  description: "A classic cut, washed and styled.",
  category: null,
  pricePaise: 20000,
  durationMinutes: 30,
};

const beardTrim: ServiceSummary = {
  id: "d0000000-0000-4000-8000-000000000022",
  slug: "beard-trim",
  name: "Beard trim",
  description: null,
  category: null,
  pricePaise: 12000,
  durationMinutes: 20,
};

describe("groupServicesByCategory", () => {
  it("keeps the database order and groups by trimmed category", () => {
    const groups = groupServicesByCategory([
      { ...haircut, category: " Hair " },
      { ...beardTrim, category: "Beard" },
      { ...haircut, id: "third", name: "Hot towel shave", category: "Hair" },
      { ...beardTrim, id: "fourth", name: "Face clean-up", category: "   " },
    ]);

    expect(groups.map((group) => group.category)).toEqual(["Hair", "Beard", null]);
    expect(groups[0]?.services.map((service) => service.name)).toEqual([
      "Haircut",
      "Hot towel shave",
    ]);
    expect(groups[2]?.services.map((service) => service.name)).toEqual(["Face clean-up"]);
  });

  it("returns an empty list for no services", () => {
    expect(groupServicesByCategory([])).toEqual([]);
  });
});

describe("Services view", () => {
  it("renders each service with its server price and link without extra copy or timings", () => {
    render(<ServicesView result={{ status: "ok", data: [haircut] }} />);

    expect(screen.getByRole("heading", { level: 3, name: "Haircut" })).toBeInTheDocument();
    expect(screen.queryByText("A classic cut, washed and styled.")).not.toBeInTheDocument();
    expect(screen.getByText("₹200")).toBeInTheDocument();
    expect(screen.queryByText(/30 min|Next opening|Checking openings/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: t("services.bookService", { service: "Haircut" }) }),
    ).toHaveAttribute("href", "/book?service=haircut");
  });

  it("only formats paise, including Indian digit grouping", () => {
    render(
      <ServicesView
        result={{
          status: "ok",
          data: [{ ...haircut, pricePaise: 123456 }],
        }}
      />,
    );

    expect(screen.getByText("₹1,234.56")).toBeInTheDocument();
  });

  it("shows a flat list without category chips when no service has a category", () => {
    render(<ServicesView result={{ status: "ok", data: [haircut, beardTrim] }} />);

    expect(
      screen.queryByRole("navigation", { name: t("services.categories.label") }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: t("services.list.heading") }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("groups into visible category sections and chip anchors when categories exist", () => {
    render(
      <ServicesView
        result={{
          status: "ok",
          data: [
            { ...haircut, category: "Hair" },
            { ...beardTrim, category: "Beard" },
            { ...haircut, id: "uncategorised", name: "Head massage" },
          ],
        }}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Hair" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Beard" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: t("services.categories.other") }),
    ).toBeInTheDocument();

    const chips = screen.getByRole("navigation", { name: t("services.categories.label") });
    expect(within(chips).getByRole("link", { name: t("services.categories.all") })).toHaveAttribute(
      "href",
      "#services-list",
    );
    expect(within(chips).getByRole("link", { name: "Hair" })).toHaveAttribute(
      "href",
      "#category-0-hair",
    );
    expect(within(chips).getByRole("link", { name: "Beard" })).toHaveAttribute(
      "href",
      "#category-1-beard",
    );
  });

  it("shows the empty state with a call action and no fabricated rows", () => {
    render(<ServicesView result={{ status: "ok", data: [] }} />);

    expect(screen.getByRole("heading", { name: t("services.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("site.actions.callShop") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("shows a plain-language error state with a retry action", () => {
    render(<ServicesView result={{ status: "error" }} />);

    expect(screen.getByRole("heading", { name: t("services.errorTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("common.retry") })).toHaveAttribute(
      "href",
      "/services",
    );
  });
});

describe("Services skeleton", () => {
  it("is busy and announces the loading status in text", () => {
    render(<ServicesSkeleton />);

    expect(screen.getByRole("status")).toHaveTextContent(t("services.loading"));
    expect(screen.getByLabelText(t("services.list.heading"))).toHaveAttribute("aria-busy", "true");
  });
});
