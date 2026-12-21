import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/manage-actions", () => ({
  saveServiceAction: vi.fn(),
  setServiceActiveAction: vi.fn(),
}));

import type { ManageServiceRow } from "@/lib/data/admin-manage";

import { ServicesSection } from "./services-section";

const SERVICE: ManageServiceRow = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "haircut",
  name: "Haircut",
  description: null,
  category: null,
  pricePaise: 20000,
  durationMinutes: 30,
  isPublished: true,
  isActive: true,
  sortOrder: 1,
};

describe("ServicesSection", () => {
  it("shows one h1, the add action and an honest empty state", () => {
    render(<ServicesSection services={[]} bufferMinutes={5} />);

    expect(screen.getByRole("heading", { level: 1, name: "Services" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add service" })).toBeInTheDocument();
    expect(screen.getByText("No services yet.")).toBeInTheDocument();
  });

  it("renders a service with its server price, duration and state badges", () => {
    render(<ServicesSection services={[SERVICE]} bufferMinutes={5} />);

    expect(screen.getByRole("heading", { level: 2, name: "Haircut" })).toBeInTheDocument();
    expect(screen.getByText(/₹200 · 30 min/)).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Haircut" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Deactivate Haircut" }),
    ).toBeInTheDocument();
  });

  it("offers activation for an inactive service", () => {
    render(
      <ServicesSection
        services={[{ ...SERVICE, isActive: false, isPublished: false }]}
        bufferMinutes={5}
      />,
    );

    expect(screen.getByRole("button", { name: "Activate Haircut" })).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();
    expect(screen.getByText("Not published")).toBeInTheDocument();
  });

  it("opens the create form with labelled fields and no client-side price field", async () => {
    render(<ServicesSection services={[]} bufferMinutes={5} />);

    fireEvent.click(screen.getByRole("button", { name: "Add service" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Slug")).toBeInTheDocument();
    expect(screen.getByLabelText("Price (₹)")).toBeInTheDocument();
    expect(screen.getByLabelText("Duration (minutes)")).toBeInTheDocument();
    expect(screen.getByLabelText("Published on the website")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    // The browser only ever sends rupee text; paise is converted on the server.
    expect(document.querySelector('input[name="pricePaise"]')).toBeNull();
  });

  it("states that the buffer is shop-wide, not a per-service field", () => {
    render(<ServicesSection services={[]} bufferMinutes={5} />);

    expect(screen.getByText(/Shop-wide buffer: 5 min/)).toBeInTheDocument();
    expect(screen.getByText(/no per-service buffer column/i)).toBeInTheDocument();
  });
});
