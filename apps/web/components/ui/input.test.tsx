import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Input } from "./input";
import { Label } from "./label";

describe("Input", () => {
  it("is associated with its label and keeps a 44 px target", () => {
    render(
      <>
        <Label htmlFor="phone">Mobile number</Label>
        <Input id="phone" type="tel" />
      </>,
    );

    const input = screen.getByLabelText("Mobile number");

    expect(input).toHaveAttribute("type", "tel");
    expect(input.className).toContain("min-h-touch");
    expect(input.className).toContain("text-base");
  });

  it("exposes invalid state and its error description", () => {
    render(
      <>
        <Label htmlFor="phone-error">Mobile number</Label>
        <Input id="phone-error" aria-invalid="true" aria-describedby="phone-error-message" />
        <p id="phone-error-message">Enter a 10-digit mobile number.</p>
      </>,
    );

    const input = screen.getByLabelText("Mobile number");

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Enter a 10-digit mobile number.");
  });

  it("can be disabled", () => {
    render(<Input aria-label="Disabled field" disabled />);

    expect(screen.getByLabelText("Disabled field")).toBeDisabled();
  });
});
