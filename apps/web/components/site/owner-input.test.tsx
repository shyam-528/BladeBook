import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { t } from "@/lib/messages";
import { hasOwnerInput, OwnerInput } from "./owner-input";

describe("OwnerInput", () => {
  it("recognises owner and owner/legal markers", () => {
    expect(hasOwnerInput("[OWNER INPUT NEEDED: retention period]")).toBe(true);
    expect(hasOwnerInput("[OWNER/LEGAL INPUT NEEDED: liability wording]")).toBe(true);
    expect(hasOwnerInput("Call or WhatsApp the shop on +91 95383 29732.")).toBe(false);
  });

  it("recognises markers without a colon too", () => {
    expect(hasOwnerInput("[OWNER INPUT NEEDED]")).toBe(true);
    expect(hasOwnerInput("[OWNER/LEGAL INPUT NEEDED]")).toBe(true);
    expect(hasOwnerInput("OWNER INPUT NEEDED without brackets is ordinary text")).toBe(false);
  });

  it("keeps the marker outside production so the owner sees what is missing", () => {
    render(<OwnerInput messageKey="site.policies.privacy.retention.body" nodeEnv="development" />);

    expect(screen.getByText(/\[OWNER INPUT NEEDED:/)).toBeInTheDocument();
    expect(screen.queryByText(t("site.policies.common.updatingNote"))).not.toBeInTheDocument();
  });

  it("replaces the marker with a contact note in production", () => {
    render(<OwnerInput messageKey="site.policies.privacy.retention.body" nodeEnv="production" />);

    expect(screen.queryByText(/OWNER INPUT NEEDED/)).not.toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(t("site.policies.common.updatingNote"))),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+91 95383 29732" })).toHaveAttribute(
      "href",
      "tel:+919538329732",
    );
    expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/919538329732",
    );
  });

  it("renders ordinary policy text unchanged in production", () => {
    render(<OwnerInput messageKey="site.policies.privacy.consent.body" nodeEnv="production" />);

    expect(screen.getByText(t("site.policies.privacy.consent.body"))).toBeInTheDocument();
  });
});
