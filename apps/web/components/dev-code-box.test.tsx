import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DevCodeBox } from "./dev-code-box";

describe("DevCodeBox", () => {
  it("shows the code and a clear dev label outside production", () => {
    render(<DevCodeBox code="123456" nodeEnv="development" />);

    expect(screen.getByText("[DEV] Your code")).toBeInTheDocument();
    expect(screen.getByText(/The code is 123456/)).toBeInTheDocument();
  });

  it("never renders in production, even with a code", () => {
    render(<DevCodeBox code="123456" nodeEnv="production" />);

    expect(screen.queryByText("[DEV] Your code")).not.toBeInTheDocument();
    expect(screen.queryByText(/123456/)).not.toBeInTheDocument();
  });

  it("renders nothing when the API returned no code", () => {
    const { container } = render(<DevCodeBox code={null} nodeEnv="development" />);

    expect(container).toBeEmptyDOMElement();
  });
});
