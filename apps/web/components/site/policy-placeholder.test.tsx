import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PolicyPlaceholder } from "./policy-placeholder";

describe("Policy placeholder", () => {
  it("shows the policy title and an honest pending note", () => {
    render(<PolicyPlaceholder titleKey="site.policies.privacy" nodeEnv="production" />);

    expect(screen.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeInTheDocument();
    expect(screen.getByText(/This policy is being updated/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call the shop" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
  });

  it("marks the missing policy text in development only", () => {
    const { rerender } = render(
      <PolicyPlaceholder titleKey="site.policies.refund" nodeEnv="development" />,
    );

    expect(
      screen.getByText("[DEV PLACEHOLDER: approved policy text required]"),
    ).toBeInTheDocument();

    rerender(<PolicyPlaceholder titleKey="site.policies.refund" nodeEnv="production" />);

    expect(
      screen.queryByText("[DEV PLACEHOLDER: approved policy text required]"),
    ).not.toBeInTheDocument();
  });
});
