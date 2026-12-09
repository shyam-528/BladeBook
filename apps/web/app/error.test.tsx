import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ErrorPage from "./error";

describe("Error boundary page", () => {
  it("announces the error, shows a support reference and retries", () => {
    const retry = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new Error("boom"), { digest: "ERR-42" });

    render(<ErrorPage error={error} retry={retry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByText("Reference: ERR-42")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(retry).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it("handles a non-Error value without a reference", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(<ErrorPage error="unexpected" retry={vi.fn()} />);

    expect(screen.getByRole("alert")).not.toHaveTextContent("Reference:");
    consoleError.mockRestore();
  });
});
