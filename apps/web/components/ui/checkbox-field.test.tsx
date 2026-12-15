import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CheckboxField } from "./checkbox-field";

describe("CheckboxField", () => {
  it("is a real checkbox with a visible label and a 44 px row", () => {
    render(
      <CheckboxField id="updates" label="WhatsApp updates" checked={false} onChange={() => {}} />,
    );

    const checkbox = screen.getByRole("checkbox", { name: "WhatsApp updates" });

    expect(checkbox).toHaveAttribute("id", "updates");
    expect(checkbox).not.toBeChecked();
    expect(checkbox.closest("label")).toHaveClass("min-h-touch");
  });

  it("reports changes and shows the tick when controlled on", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <CheckboxField id="offers" label="Offers" checked={false} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Offers" }));
    expect(onChange).toHaveBeenCalledTimes(1);

    rerender(<CheckboxField id="offers" label="Offers" checked onChange={onChange} />);
    expect(screen.getByRole("checkbox", { name: "Offers" })).toBeChecked();
  });

  it("renders a hint tied to the label text", () => {
    render(
      <CheckboxField
        id="marketing"
        label="Offers and rebooking"
        hint="Optional. Reply STOP to any message."
        checked={false}
        onChange={() => {}}
      />,
    );

    expect(screen.getByText("Optional. Reply STOP to any message.")).toBeInTheDocument();
  });
});
