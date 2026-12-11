import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import PrivacyPolicyPage, { metadata } from "./page";

describe("Privacy policy page", () => {
  it("renders the title, draft note and last updated date", () => {
    render(<PrivacyPolicyPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: t("site.policies.privacy.title") }),
    ).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.common.draftTitle"))).toBeInTheDocument();
    expect(
      screen.getByText(t("site.policies.common.lastUpdated", { date: "11 December 2026" })),
    ).toBeInTheDocument();
  });

  it("describes the data this app collects and the choices people have", () => {
    render(<PrivacyPolicyPage />);

    expect(screen.getByText(t("site.policies.privacy.collect.name"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.privacy.collect.otp"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.privacy.rights.export"))).toBeInTheDocument();
    expect(screen.getByText(t("site.policies.privacy.rights.delete"))).toBeInTheDocument();
    expect(screen.getByText(/Digital Personal Data Protection Act/)).toBeInTheDocument();
  });

  it("has its own title and description for search results", () => {
    expect(metadata.title).toBe(t("site.policies.privacy.meta.title"));
    expect(metadata.description).toBe(t("site.policies.privacy.meta.description"));
  });
});
