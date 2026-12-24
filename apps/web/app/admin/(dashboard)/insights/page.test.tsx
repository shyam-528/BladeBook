import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const insightsService = vi.hoisted(() => ({ loadInsights: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-insights", () => insightsService);

import { SHOP_TIME_ZONE } from "@/lib/admin/today";
import type { InsightsView } from "@/lib/server/admin-insights";
import { todayKey } from "@/lib/datetime";
import { t } from "@/lib/messages";

import AdminInsightsPage from "./page";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function view(overrides: Partial<InsightsView> = {}): InsightsView {
  return {
    from: "2026-12-22",
    to: "2026-12-22",
    days: 1,
    timeZone: "Asia/Kolkata",
    hasAnyData: true,
    bookingsCount: 1,
    revenue: {
      capturedPaise: 20_000,
      refundedPaise: 5_000,
      netPaise: 15_000,
      days: [{ day: "2026-12-22", capturedPaise: 20_000, refundedPaise: 5_000, netPaise: 15_000 }],
      paymentCount: 1,
      refundCount: 1,
      hasMoney: true,
    },
    utilisation: {
      overall: {
        bookedMinutes: 45,
        availableMinutes: 540,
        percent: 8.3,
        rawPercent: 8.3,
        capped: false,
      },
      rows: [
        {
          staffId: "s1",
          displayName: "Barber A",
          bookedMinutes: 45,
          availableMinutes: 540,
          percent: 8.3,
          rawPercent: 8.3,
          capped: false,
        },
      ],
    },
    repeat: { repeatCustomers: 0, visitingCustomers: 1, percent: 0, completedVisits: 1 },
    noShow: {
      noShows: 0,
      completed: 1,
      cancelledLate: 0,
      cancelledUnknown: 0,
      cancelledEarly: 0,
      windowMinutes: 120,
      percent: 0,
    },
    peakHours: {
      rows: [{ hour: 10, count: 2 }],
      busiest: [{ hour: 10, count: 2 }],
      total: 2,
      maxCount: 2,
    },
    ...overrides,
  };
}

async function renderPage(
  params: Record<string, string> = { from: "2026-12-22", to: "2026-12-22" },
) {
  const ui = await AdminInsightsPage({ searchParams: Promise.resolve(params) } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(OWNER);
  insightsService.loadInsights.mockResolvedValue({ status: "ok", data: view() });
});

describe("Insights page", () => {
  it("renders one h1, the range form and the five metric cards", async () => {
    await renderPage();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: t("admin.insights.title") }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(t("admin.insights.range.from"))).toHaveValue("2026-12-22");
    expect(screen.getByLabelText(t("admin.insights.range.to"))).toHaveValue("2026-12-22");

    for (const key of [
      "admin.insights.revenue.title",
      "admin.insights.utilisation.title",
      "admin.insights.repeat.title",
      "admin.insights.noShow.title",
      "admin.insights.peak.title",
    ] as const) {
      expect(screen.getByRole("heading", { level: 2, name: t(key) })).toBeInTheDocument();
    }

    expect(screen.getAllByText("₹150").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Barber A").length).toBeGreaterThan(0);
  });

  it("shows the empty state without data", async () => {
    insightsService.loadInsights.mockResolvedValue({
      status: "ok",
      data: view({ hasAnyData: false }),
    });

    await renderPage();

    expect(screen.getByText(t("admin.insights.states.emptyTitle"))).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 2, name: t("admin.insights.revenue.title") }),
    ).not.toBeInTheDocument();
  });

  it("explains the utilisation cap when bookings exceed the hours", async () => {
    insightsService.loadInsights.mockResolvedValue({
      status: "ok",
      data: view({
        utilisation: {
          overall: {
            bookedMinutes: 90,
            availableMinutes: 60,
            percent: 100,
            rawPercent: 150,
            capped: true,
          },
          rows: [],
        },
      }),
    });

    await renderPage();

    expect(screen.getByText(/150%/)).toBeInTheDocument();
    expect(screen.getByText(t("admin.insights.utilisation.empty"))).toBeInTheDocument();
  });

  it("shows an error with a retry link to the same range", async () => {
    insightsService.loadInsights.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "down", status: 503 },
    });

    await renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent(t("admin.insights.states.errorTitle"));
    expect(screen.getByRole("link", { name: t("admin.insights.states.retry") })).toHaveAttribute(
      "href",
      "/admin/insights?from=2026-12-22&to=2026-12-22",
    );
  });

  it("shows a no-access error without a retry for a forbidden service result", async () => {
    insightsService.loadInsights.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "no", status: 403 },
    });

    await renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent(t("admin.insights.states.forbiddenTitle"));
    expect(
      screen.queryByRole("link", { name: t("admin.insights.states.retry") }),
    ).not.toBeInTheDocument();
  });

  it("reports an invalid range and shows the default week", async () => {
    await renderPage({ from: "2026-12-31", to: "2026-12-01" });

    expect(screen.getByRole("alert")).toHaveTextContent(t("admin.insights.range.order"));

    const today = todayKey(SHOP_TIME_ZONE);

    expect(insightsService.loadInsights).toHaveBeenCalledWith(OWNER, expect.any(String), today);
  });

  it("stops at the guard: a denied role never reaches the service", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(insightsService.loadInsights).not.toHaveBeenCalled();
  });
});
