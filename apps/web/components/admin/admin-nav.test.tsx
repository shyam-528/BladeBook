import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ usePathname: vi.fn() }));

vi.mock("next/navigation", () => navigation);

import { AdminNav } from "./admin-nav";

beforeEach(() => {
  navigation.usePathname.mockReturnValue("/admin");
});

describe("AdminNav", () => {
  it("shows every area to the owner", () => {
    render(<AdminNav role="owner" />);

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Today",
      "Manage",
      "Customers",
      "Automations",
      "Money",
      "Insights",
      "Settings",
      "Audit log",
    ]);
  });

  it("limits the receptionist to front-desk areas", () => {
    render(<AdminNav role="receptionist" />);

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Today",
      "Customers",
      "Money",
    ]);
  });

  it("shows the barber only Today", () => {
    render(<AdminNav role="barber" />);

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Today"]);
  });

  it("marks the current page with aria-current", () => {
    navigation.usePathname.mockReturnValue("/admin/money");

    render(<AdminNav role="owner" />);

    expect(screen.getByRole("link", { name: "Money" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });
});
