import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./button";

describe("Button", () => {
  it("renders a button with its accessible name and a 48 px default target", () => {
    render(<Button>Book now</Button>);

    const button = screen.getByRole("button", { name: "Book now" });

    expect(button).toHaveAttribute("type", "button");
    expect(button.className).toContain("min-h-touch-lg");
  });

  it("keeps a 44 px minimum target for the small size", () => {
    render(<Button size="sm">Small</Button>);

    expect(screen.getByRole("button", { name: "Small" }).className).toContain("min-h-touch");
  });

  it("applies the requested variant", () => {
    render(<Button variant="destructive">Cancel booking</Button>);

    expect(screen.getByRole("button", { name: "Cancel booking" }).className).toContain(
      "bg-destructive",
    );
  });

  it.each(["default", "sm", "lg", "icon"] as const)(
    "keeps Ink text on Brass for the primary button at size %s",
    (size) => {
      render(
        <Button size={size} aria-label="Primary action">
          Book
        </Button>,
      );

      const className = screen.getByRole("button", { name: "Primary action" }).className;

      expect(className).toContain("bg-primary");
      expect(className).toContain("text-primary-foreground");
    },
  );

  it("renders its child as a link when asChild is set", () => {
    render(
      <Button asChild variant="outline">
        <a href="/services">Services</a>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Services" });

    expect(link).toHaveAttribute("href", "/services");
    expect(link.className).toContain("border-ink");
    expect(link).not.toHaveAttribute("type");
  });

  it("does not fire onClick when disabled", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Disabled
      </Button>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Disabled" }));

    expect(onClick).not.toHaveBeenCalled();
  });
});
