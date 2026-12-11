import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import RefundPolicyPage, { metadata } from "./page";

describe("Refund policy page", () => {
  it("renders the title, draft note and last updated date", () => {
    render(<RefundPolicyPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: t("site.policies.refund.title") }),
    ).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.common.draftTitle"))).toBeInTheDocument();
    expect(
      screen.getByText(t("site.policies.common.lastUpdated", { date: "11 December 2026" })),
    ).toBeInTheDocument();
  });

  it("states the verified 2-hour full refund rule", () => {
    render(<RefundPolicyPage />);

    expect(screen.getByText(t("site.policies.refund.rule.body"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.refund.rule.body"))).toHaveTextContent(/full refund/i);
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("site.policies.refund.meta.title"));
    expect(metadata.description).toBe(t("site.policies.refund.meta.description"));
  });
});
