import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CancellationPolicyPage from "./cancellation/page";
import PrivacyPolicyPage from "./privacy/page";
import RefundPolicyPage from "./refund/page";
import TermsOfServicePage from "./terms/page";

/**
 * Development markers must never reach production (docs/UX-JOURNEYS.md §8.2).
 * NODE_ENV is stubbed per render, so both branches are covered without a
 * production build.
 */
describe("policy pages in production", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["privacy", PrivacyPolicyPage],
    ["cancellation", CancellationPolicyPage],
    ["refund", RefundPolicyPage],
    ["terms", TermsOfServicePage],
  ] as const)("hide owner-input markers on the %s policy", (_, PolicyPage) => {
    vi.stubEnv("NODE_ENV", "production");

    const { container } = render(<PolicyPage />);

    expect(container.textContent).not.toMatch(/OWNER(\/LEGAL)? INPUT NEEDED/);
    expect(container.textContent).toContain("This policy is being updated");
  });
});
