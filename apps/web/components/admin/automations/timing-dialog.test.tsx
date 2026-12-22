import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/automations-actions", () => ({
  updateAutomationTimingAction: vi.fn(),
}));

import { TimingDialog } from "./timing-dialog";

describe("TimingDialog", () => {
  it("opens with the server value and this rule's bounds", () => {
    render(
      <TimingDialog
        ruleId="33333333-3333-4333-8333-333333333333"
        name="A2 day-before reminder"
        offsetMinutes={-1440}
        bounds={{ min: -10_080, max: -5 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit timing for A2 day-before reminder" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Edit timing for A2 day-before reminder" }),
    ).toBeInTheDocument();

    const input = screen.getByLabelText("Offset (minutes)");

    expect(input).toHaveValue(-1440);
    expect(input).toHaveAttribute("min", "-10080");
    expect(input).toHaveAttribute("max", "-5");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByText(/Allowed for this rule: -10080 to -5 minutes/)).toBeInTheDocument();
  });
});
