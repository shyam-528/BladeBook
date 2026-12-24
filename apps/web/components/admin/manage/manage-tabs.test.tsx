import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ usePathname: vi.fn() }));

vi.mock("next/navigation", () => navigation);

import { ManageTabs } from "./manage-tabs";

describe("ManageTabs", () => {
  it("links every Manage section and marks the current one", () => {
    navigation.usePathname.mockReturnValue("/admin/manage/staff");

    render(<ManageTabs />);

    expect(screen.getByRole("navigation", { name: "Manage sections" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Staff" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Services" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Gallery" })).toHaveAttribute(
      "href",
      "/admin/manage/gallery",
    );
    expect(screen.getByRole("link", { name: "Inventory" })).toHaveAttribute(
      "href",
      "/admin/manage/inventory",
    );
    expect(screen.getAllByRole("link")).toHaveLength(8);
  });
});
