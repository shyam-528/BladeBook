import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Spinner } from "./spinner";

describe("Spinner", () => {
  it("announces its label once through a status role", () => {
    render(<Spinner />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("is silent when visible text already explains the state", () => {
    render(<Spinner label="" />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
