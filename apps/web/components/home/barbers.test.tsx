import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { barberInitials, BarbersView } from "./barbers";

const barber = {
  id: "d0000000-0000-4000-8000-000000000003",
  displayName: "Barber A",
  title: "Barber",
};

describe("Barbers", () => {
  it("renders the barber name, title and initials avatar", () => {
    render(<BarbersView result={{ status: "ok", data: [barber] }} />);

    expect(screen.getByRole("heading", { name: "Barber A" })).toBeInTheDocument();
    expect(screen.getByText("Barber")).toBeInTheDocument();
    expect(screen.getByText("BA")).toBeInTheDocument();
  });

  it("shows the empty state with a call action when there are no barbers", () => {
    render(<BarbersView result={{ status: "ok", data: [] }} />);

    expect(screen.getByRole("heading", { name: t("home.barbers.emptyTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("site.actions.callShop") })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  it("shows a plain-language error state with a retry action", () => {
    render(<BarbersView result={{ status: "error" }} />);

    expect(screen.getByRole("heading", { name: t("home.barbers.errorTitle") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("common.retry") })).toHaveAttribute("href", "/");
  });

  it("builds initials from up to two words and never returns an empty label", () => {
    expect(barberInitials("Barber A")).toBe("BA");
    expect(barberInitials("  shyam  kumar  ")).toBe("SK");
    expect(barberInitials("HoneyGlow")).toBe("H");
    expect(barberInitials("   ")).toBe("?");
  });
});
