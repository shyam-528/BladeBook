import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/admin/automations-actions", () => ({
  setAutomationEnabledAction: vi.fn(async () => ({ outcome: "idle", code: null })),
}));

import { RuleSwitch } from "./rule-switch";

const BASE = {
  ruleId: "11111111-1111-4111-8111-111111111111",
  name: "A1 booking confirmation",
};

describe("RuleSwitch", () => {
  it("exposes an accessible switch with its state as text", () => {
    render(<RuleSwitch {...BASE} isEnabled={true} isCritical={false} />);

    const control = screen.getByRole("switch", { name: "Turn off A1 booking confirmation" });

    expect(control).toHaveAttribute("aria-checked", "true");
    expect(control).toHaveTextContent("On");
  });

  it("reads Off for a disabled rule and offers to turn it on", () => {
    render(<RuleSwitch {...BASE} isEnabled={false} isCritical={false} />);

    const control = screen.getByRole("switch", { name: "Turn on A1 booking confirmation" });

    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control).toHaveTextContent("Off");
  });

  it("asks before turning off a critical rule and says what customers miss", () => {
    render(<RuleSwitch {...BASE} isEnabled={true} isCritical={true} />);

    fireEvent.click(screen.getByRole("switch", { name: "Turn off A1 booking confirmation" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Turn off A1 booking confirmation?" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Customers will stop receiving this message/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep it on" })).toBeInTheDocument();
  });

  it("does not ask for a non-critical rule", () => {
    render(<RuleSwitch {...BASE} isEnabled={true} isCritical={false} />);

    fireEvent.click(screen.getByRole("switch", { name: "Turn off A1 booking confirmation" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
