import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const automationsService = vi.hoisted(() => ({ loadAutomations: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-automations", () => automationsService);
vi.mock("@/app/admin/automations-actions", () => ({
  sendTestAutomationMessageAction: vi.fn(),
  setAutomationEnabledAction: vi.fn(),
  updateAutomationTimingAction: vi.fn(),
}));

import { EMPTY_LOG_FILTERS } from "@/lib/admin/automations";
import { t } from "@/lib/messages";
import type { AutomationsView } from "@/lib/server/admin-automations";

import AdminAutomationsPage from "./page";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function view(overrides: Partial<AutomationsView> = {}): AutomationsView {
  return {
    rules: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        code: "a1_booking_confirmation",
        name: "A1 booking confirmation",
        description: null,
        triggerEvent: "appointment.confirmed",
        channel: "whatsapp",
        timingOffsetMinutes: 0,
        isEnabled: true,
        template: null,
        lastActivity: null,
      },
    ],
    ruleOptions: [{ code: "a1_booking_confirmation", name: "A1 booking confirmation" }],
    log: [],
    failed: [],
    filters: EMPTY_LOG_FILTERS,
    group: "all",
    hasRules: true,
    timeZone: "Asia/Kolkata",
    ...overrides,
  };
}

async function renderPage(params: Record<string, string> = {}) {
  const ui = await AdminAutomationsPage({ searchParams: Promise.resolve(params) } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  automationsService.loadAutomations.mockResolvedValue({ status: "ok", data: view() });
});

describe("Automations page", () => {
  it("guards the area and passes the normalised group and log filters", async () => {
    await renderPage({
      group: "money",
      logRule: "a1_booking_confirmation",
      logStatus: "failed",
      logFrom: "2026-12-01",
      logTo: "not-a-date",
    });

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("automations");
    expect(automationsService.loadAutomations).toHaveBeenCalledWith(ACTOR, {
      group: "money",
      logFilters: {
        rule: "a1_booking_confirmation",
        status: "failed",
        from: "2026-12-01",
        to: "",
      },
    });
    expect(screen.getByRole("heading", { level: 1, name: "Automations" })).toBeInTheDocument();
  });

  it("shows the load error with a retry", async () => {
    automationsService.loadAutomations.mockResolvedValue({
      status: "error",
      error: { code: "AUTOMATION_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.automations.states.loadErrorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.automations.states.retry") })).toHaveAttribute(
      "href",
      "/admin/automations",
    );
  });

  it("explains a forbidden role without a dead retry", async () => {
    automationsService.loadAutomations.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.automations.states.forbiddenTitle"))).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.automations.states.retry") }),
    ).not.toBeInTheDocument();
  });
});
