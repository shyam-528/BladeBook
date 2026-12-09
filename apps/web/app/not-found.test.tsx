import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import NotFound from "./not-found";

describe("Not found page", () => {
  it("explains the problem and offers a way home", () => {
    render(<NotFound />);

    expect(screen.getByRole("status")).toHaveTextContent("Page not found");
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
  });
});
