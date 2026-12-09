import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ErrorState } from "./error-state";

describe("ErrorState", () => {
  it("is announced as an alert with a reference and a retry action", () => {
    render(
      <ErrorState
        title="Something went wrong"
        description="This page could not load."
        reference="ABC-123"
        action={<button type="button">Try again</button>}
      />,
    );

    const alert = screen.getByRole("alert");

    expect(alert).toHaveTextContent("Something went wrong");
    expect(alert).toHaveTextContent("This page could not load.");
    expect(alert).toHaveTextContent("Reference: ABC-123");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("omits the reference when none is provided", () => {
    render(<ErrorState title="Something went wrong" />);

    expect(screen.getByRole("alert")).not.toHaveTextContent("Reference:");
  });
});
