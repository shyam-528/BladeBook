import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty-state";

describe("EmptyState", () => {
  it("announces a heading, one sentence and one action", () => {
    render(
      <EmptyState
        title="No bookings yet"
        description="Your upcoming bookings will appear here."
        action={<a href="/book">Book a slot</a>}
      />,
    );

    const status = screen.getByRole("status");

    expect(status).toHaveTextContent("No bookings yet");
    expect(status).toHaveTextContent("Your upcoming bookings will appear here.");
    expect(screen.getByRole("heading", { level: 2, name: "No bookings yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book a slot" })).toHaveAttribute("href", "/book");
  });

  it("renders without optional parts", () => {
    render(<EmptyState title="Nothing here" />);

    expect(screen.getByRole("status")).toHaveTextContent("Nothing here");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
