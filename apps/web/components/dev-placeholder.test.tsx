import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DevPlaceholder } from "./dev-placeholder";

const label = "[DEV PLACEHOLDER: logo]";

describe("DevPlaceholder", () => {
  it("shows the labelled placeholder outside production", () => {
    render(<DevPlaceholder label={label} nodeEnv="development" />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("renders nothing in production", () => {
    render(<DevPlaceholder label={label} nodeEnv="production" />);

    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });
});
