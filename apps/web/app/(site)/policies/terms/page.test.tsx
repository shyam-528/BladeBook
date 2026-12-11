import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import TermsOfServicePage, { metadata } from "./page";

describe("Terms of service page", () => {
  it("renders the title, draft note and last updated date", () => {
    render(<TermsOfServicePage />);

    expect(
      screen.getByRole("heading", { level: 1, name: t("site.policies.terms.title") }),
    ).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.common.draftTitle"))).toBeInTheDocument();
    expect(
      screen.getByText(t("site.policies.common.lastUpdated", { date: "11 December 2026" })),
    ).toBeInTheDocument();
  });

  it("states how payment works without inventing GST registration", () => {
    render(<TermsOfServicePage />);

    expect(screen.getByText(t("site.policies.terms.prices.payment"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.terms.prices.payment"))).toHaveTextContent(
      /not GST registered/i,
    );
    expect(screen.getByText(t("site.policies.terms.booking.contact"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("site.policies.terms.meta.title"));
    expect(metadata.description).toBe(t("site.policies.terms.meta.description"));
  });
});
