import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/automations-actions", () => ({
  sendTestAutomationMessageAction: vi.fn(),
  setAutomationEnabledAction: vi.fn(),
  updateAutomationTimingAction: vi.fn(),
}));

import { EMPTY_LOG_FILTERS } from "@/lib/admin/automations";
import type { AutomationRuleView, AutomationsView } from "@/lib/server/admin-automations";

import { AutomationsBoard } from "./automations-board";

function ruleView(overrides: Partial<AutomationRuleView> = {}): AutomationRuleView {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    code: "a1_booking_confirmation",
    name: "A1 booking confirmation",
    description: "Send booking details.",
    triggerEvent: "appointment.confirmed",
    channel: "whatsapp",
    timingOffsetMinutes: 0,
    isEnabled: true,
    template: {
      id: "t1",
      code: "a1_booking_confirmation",
      name: "A1 booking confirmation",
      channel: "whatsapp",
      language: "en",
      body: "Hi {{customer_name}}",
      variables: ["customer_name"],
      providerTemplateName: null,
      isActive: true,
    },
    lastActivity: null,
    ...overrides,
  };
}

function view(overrides: Partial<AutomationsView> = {}): AutomationsView {
  return {
    rules: [
      ruleView(),
      ruleView({
        id: "22222222-2222-4222-8222-222222222222",
        code: "a2_day_before_reminder",
        name: "A2 day-before reminder",
        timingOffsetMinutes: -1440,
        lastActivity: {
          status: "failed",
          eventType: "failed",
          errorCode: "provider_rejected",
          channel: "whatsapp",
          occurredAt: "2026-12-21T10:00:00.000Z",
        },
      }),
      ruleView({
        id: "33333333-3333-4333-8333-333333333333",
        code: "a12_payment_receipt",
        name: "A12 payment and receipt",
        isEnabled: false,
        timingOffsetMinutes: 0,
        template: null,
      }),
    ],
    ruleOptions: [
      { code: "a1_booking_confirmation", name: "A1 booking confirmation" },
      { code: "a2_day_before_reminder", name: "A2 day-before reminder" },
      { code: "a12_payment_receipt", name: "A12 payment and receipt" },
    ],
    log: [
      {
        id: "e1",
        ruleCode: "a1_booking_confirmation",
        channel: "whatsapp",
        status: "sent",
        errorCode: null,
        recipientMasked: "+91 ••••• 3210",
        attempt: 1,
        occurredAt: "2026-12-21T10:00:00.000Z",
      },
    ],
    failed: [
      {
        id: "o1",
        ruleCode: "a2_day_before_reminder",
        channel: "whatsapp",
        status: "failed",
        attempts: 4,
        maxAttempts: 4,
        deadLettered: true,
        lastErrorCode: "channel_unavailable",
        recipientMasked: "+91 ••••• 4321",
        updatedAt: "2026-12-21T09:00:00.000Z",
      },
    ],
    filters: EMPTY_LOG_FILTERS,
    group: "all",
    hasRules: true,
    timeZone: "Asia/Kolkata",
    ...overrides,
  };
}

describe("AutomationsBoard", () => {
  it("renders one h1, the policy and the grouped rule list", () => {
    render(<AutomationsBoard view={view()} />);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Automations" })).toBeInTheDocument();
    expect(screen.getByText(/Quiet hours 21:00-09:00/)).toBeInTheDocument();
    expect(screen.getByText(/Marketing cap 2\/month/)).toBeInTheDocument();
    expect(
      screen.getByText("STOP handling arrives with WhatsApp inbound support"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Booking" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Money" })).toBeInTheDocument();
  });

  it("shows accessible switches for enabled and disabled rules, including disabled ones", () => {
    render(<AutomationsBoard view={view()} />);

    expect(
      screen.getByRole("switch", { name: "Turn off A1 booking confirmation" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Turn on A12 payment and receipt" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("shows timing, an edit action only where timing applies, and last activity", () => {
    render(<AutomationsBoard view={view()} />);

    expect(screen.getByText("1 d before")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit timing for A2 day-before reminder" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit timing for A1/ })).not.toBeInTheDocument();
    expect(screen.getByText(/provider_rejected/)).toBeInTheDocument();
    expect(screen.getAllByText("No activity yet.").length).toBeGreaterThan(0);
  });

  it("never shows a raw recipient in the delivery or failure log", () => {
    render(<AutomationsBoard view={view()} />);

    expect(screen.getByText("+91 ••••• 3210")).toBeInTheDocument();
    expect(screen.getByText("+91 ••••• 4321")).toBeInTheDocument();
    expect(screen.getByText("Dead-lettered")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("9876543210");
  });

  it("marks marketing rules as needing the marketing opt-in", () => {
    render(
      <AutomationsBoard
        view={view({
          rules: [
            ruleView({
              code: "a15_review_request",
              name: "A15 thank you and review",
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText(/marketing opt-in/i)).toBeInTheDocument();
  });

  it("shows the filtered empty state", () => {
    render(<AutomationsBoard view={view({ rules: [] })} />);

    expect(screen.getByText("No automations match this filter.")).toBeInTheDocument();
  });

  it("shows the honest empty state when no rules exist", () => {
    render(<AutomationsBoard view={view({ rules: [], hasRules: false })} />);

    expect(screen.getByText("No automations configured.")).toBeInTheDocument();
  });

  it("offers rule, status and date filters on the log", () => {
    render(
      <AutomationsBoard
        view={view({
          filters: {
            rule: "a1_booking_confirmation",
            status: "failed",
            from: "2026-12-01",
            to: "",
          },
        })}
      />,
    );

    expect(screen.getByLabelText("Automation")).toHaveValue("a1_booking_confirmation");
    expect(screen.getByLabelText("Status")).toHaveValue("failed");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Apply filters" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("distinguishes an empty filtered log from an empty log", () => {
    render(
      <AutomationsBoard
        view={view({
          log: [],
          failed: [],
          filters: { rule: "", status: "sent", from: "", to: "" },
        })}
      />,
    );

    expect(screen.getByText("No delivery events match these filters.")).toBeInTheDocument();
    expect(screen.queryByText("No messages sent yet.")).not.toBeInTheDocument();
  });

  it("shows the log empty states", () => {
    render(<AutomationsBoard view={view({ log: [], failed: [] })} />);

    expect(screen.getByText("No messages sent yet.")).toBeInTheDocument();
    expect(screen.getByText("No failed messages.")).toBeInTheDocument();
  });
});
