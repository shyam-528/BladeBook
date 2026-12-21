import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FieldError, ManageFeedback } from "./manage-feedback";

describe("ManageFeedback", () => {
  it("renders nothing for the idle state", () => {
    const { container } = render(<ManageFeedback state={{ outcome: "idle", code: null }} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("maps a success code to catalogue text", () => {
    render(<ManageFeedback state={{ outcome: "success", code: "saved" }} />);

    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
  });

  it("reports the A10 counts after a time-off save", () => {
    render(
      <ManageFeedback
        state={{
          outcome: "success",
          code: "timeOffCreated",
          values: { affected: "2", offered: "1", unresolved: "1", ownerAlerts: "1" },
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Time off saved. Affected bookings: 2. Offers queued: 1. Unresolved: 1. Owner alerts: 1.",
    );
  });

  it("announces errors immediately and never shows a raw server message", () => {
    render(
      <ManageFeedback
        state={{ outcome: "error", code: "duplicate", fieldErrors: { code: "Taken." } }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("That value is already in use.");
    expect(screen.queryByText("Taken.")).not.toBeInTheDocument();
  });
});

describe("FieldError", () => {
  it("renders only the message for the named field", () => {
    const state = {
      outcome: "error" as const,
      code: "validation" as const,
      fieldErrors: { priceRupees: "Enter a price." },
    };

    render(<FieldError state={state} name="priceRupees" />);
    expect(screen.getByText("Enter a price.")).toBeInTheDocument();
  });

  it("renders nothing when that field has no error", () => {
    const { container } = render(
      <FieldError state={{ outcome: "error", code: "validation" }} name="name" />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
