import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const settingsService = vi.hoisted(() => ({ loadShopSettings: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-settings", () => settingsService);

import { t } from "@/lib/messages";
import type { ShopSettingsView } from "@/lib/server/admin-settings";
import { shop } from "@/lib/shop";

import AdminSettingsPage from "./page";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function view(overrides: Partial<ShopSettingsView> = {}): ShopSettingsView {
  return {
    timeZone: "Asia/Kolkata",
    timeZoneStored: false,
    timeZoneUpdatedAt: null,
    rules: [
      {
        key: "slot_step_minutes",
        value: 15,
        unit: "minutes",
        source: "stored",
        updatedAt: "2026-12-20T05:00:00.000Z",
      },
      {
        key: "deposit_paise",
        value: 10000,
        unit: "paise",
        source: "default",
        updatedAt: null,
      },
    ],
    ...overrides,
  };
}

async function renderPage() {
  const ui = await AdminSettingsPage();
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(OWNER);
  settingsService.loadShopSettings.mockResolvedValue({ status: "ok", data: view() });
});

describe("Settings page", () => {
  it("renders one h1, the verified shop facts and the timezone", async () => {
    await renderPage();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: t("admin.settings.title") })).toBeInTheDocument();
    expect(screen.getByText(shop.name)).toBeInTheDocument();
    expect(screen.getByText(shop.phoneDisplay)).toBeInTheDocument();
    expect(screen.getByText(shop.hours)).toBeInTheDocument();
    expect(screen.getByText(shop.closedDay)).toBeInTheDocument();
    expect(screen.getByText("Asia/Kolkata")).toBeInTheDocument();
    expect(screen.getByText(t("admin.settings.shop.timezoneDefault"))).toBeInTheDocument();
    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("settings");
  });

  it("shows stored and default booking rules with their source", async () => {
    await renderPage();

    expect(screen.getByText(t("admin.settings.rules.slot_step_minutes"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.settings.units.minutes", { count: 15 }))).toBeInTheDocument();
    expect(screen.getByText(t("admin.settings.rules.sourceStored"))).toBeInTheDocument();
    expect(screen.getByText("₹100")).toBeInTheDocument();
    expect(screen.getByText(t("admin.settings.rules.sourceDefault"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.settings.rules.defaultHint"))).toBeInTheDocument();
  });

  it("states that the view is read-only", async () => {
    await renderPage();

    expect(screen.getByText(t("admin.settings.readOnlyNote"))).toBeInTheDocument();
  });

  it("shows the load error with a retry", async () => {
    settingsService.loadShopSettings.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.settings.states.errorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.settings.states.retry") })).toHaveAttribute(
      "href",
      "/admin/settings",
    );
  });

  it("explains a forbidden role without a retry", async () => {
    settingsService.loadShopSettings.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.settings.states.forbiddenTitle"))).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.settings.states.retry") }),
    ).not.toBeInTheDocument();
  });

  it("denies a receptionist before loading settings", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/denied"));

    await expect(renderPage()).rejects.toThrow("redirect:/admin/denied");
    expect(settingsService.loadShopSettings).not.toHaveBeenCalled();
  });
});
