import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import CancellationPolicyPage, { metadata } from "./page";

describe("Cancellation policy page", () => {
  it("renders the title, draft note and last updated date", () => {
    render(<CancellationPolicyPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: t("site.policies.cancellation.title") }),
    ).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.common.draftTitle"))).toBeInTheDocument();
    expect(
      screen.getByText(t("site.policies.common.lastUpdated", { date: "11 December 2026" })),
    ).toBeInTheDocument();
  });

  it("states the 2-hour rule and the ways to cancel", () => {
    render(<CancellationPolicyPage />);

    expect(screen.getByText(t("site.policies.cancellation.free.body"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.cancellation.how.link"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.cancellation.how.phone"))).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("site.policies.cancellation.meta.title"));
    expect(metadata.description).toBe(t("site.policies.cancellation.meta.description"));
  });
});
