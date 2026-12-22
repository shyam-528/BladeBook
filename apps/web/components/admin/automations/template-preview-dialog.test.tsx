import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/automations-actions", () => ({
  sendTestAutomationMessageAction: vi.fn(),
}));

import { TemplatePreviewDialog, type PreviewRuleData } from "./template-preview-dialog";

const RULE: PreviewRuleData = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "a1_booking_confirmation",
  name: "A1 booking confirmation",
  template: {
    code: "a1_booking_confirmation",
    name: "A1 booking confirmation",
    channel: "whatsapp",
    language: "en",
    body: "Hi {{customer_name}}, your booking is {{appointment_time}}.",
    variables: ["customer_name", "appointment_time"],
    isActive: true,
  },
};

describe("TemplatePreviewDialog", () => {
  it("renders a clearly marked preview with sample values", () => {
    render(<TemplatePreviewDialog rule={RULE} />);

    fireEvent.click(screen.getByRole("button", { name: "Preview A1 booking confirmation" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Template preview" })).toBeInTheDocument();
    expect(
      screen.getByText(/Preview only\. Sample values replace every variable/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Hi Sample Customer, your booking is Wed 09 Dec 2026 at 10:00."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\{\{customer_name\}\}/)).not.toBeInTheDocument();
    expect(screen.getByText("customer_name:")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send test" })).toBeInTheDocument();
    expect(screen.getByText(/never to a customer/)).toBeInTheDocument();
  });

  it("explains a rule with no template and offers no test send", () => {
    render(<TemplatePreviewDialog rule={{ ...RULE, template: null }} />);

    fireEvent.click(screen.getByRole("button", { name: "Preview A1 booking confirmation" }));

    expect(screen.getByText("No template linked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send test" })).not.toBeInTheDocument();
  });
});
