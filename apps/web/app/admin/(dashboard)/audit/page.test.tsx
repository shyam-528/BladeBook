import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const auditService = vi.hoisted(() => ({ loadAuditPage: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-audit", () => auditService);

import { t } from "@/lib/messages";
import type { AuditPageView } from "@/lib/server/admin-audit";

import AdminAuditPage from "./page";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function view(overrides: Partial<AuditPageView> = {}): AuditPageView {
  return {
    entries: [],
    pageInfo: {
      page: 1,
      pageSize: 25,
      total: 0,
      pageCount: 1,
      from: 0,
      to: 0,
      hasPrevious: false,
      hasNext: false,
    },
    staff: [],
    ...overrides,
  };
}

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    createdAt: "2026-12-22T05:00:00.000Z",
    actorGroup: "owner" as const,
    actorStaffId: "s1",
    actorStaffName: "Demo Owner",
    action: "money.expense.create",
    entityTable: "expenses",
    entityId: "e0000000-0000-4000-8000-000000000001",
    details: [{ key: "amountPaise" as const, kind: "money" as const, value: 20000 }],
    ...overrides,
  };
}

async function renderPage(params: Record<string, string> = {}) {
  const ui = await AdminAuditPage({ searchParams: Promise.resolve(params) } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(OWNER);
  auditService.loadAuditPage.mockResolvedValue({ status: "ok", data: view() });
});

describe("Audit page", () => {
  it("renders one h1, the filters and the empty state", async () => {
    await renderPage();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: t("admin.audit.title") })).toBeInTheDocument();
    expect(screen.getByLabelText(t("admin.audit.filters.actor"))).toBeInTheDocument();
    expect(screen.getByLabelText(t("admin.audit.filters.staff"))).toBeInTheDocument();
    expect(screen.getByLabelText(t("admin.audit.filters.from"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.audit.states.emptyTitle"))).toBeInTheDocument();
    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("audit");
  });

  it("renders an accessible table with the actor, action and safe details", async () => {
    auditService.loadAuditPage.mockResolvedValue({
      status: "ok",
      data: view({ entries: [entry()], pageInfo: view().pageInfo, staff: [] }),
    });

    await renderPage();

    const table = screen.getByRole("table");

    expect(table).toHaveAccessibleName(t("admin.audit.table.caption"));
    expect(screen.getByRole("columnheader", { name: t("admin.audit.table.time") })).toHaveAttribute(
      "scope",
      "col",
    );
    expect(screen.getAllByText("money.expense.create").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Demo Owner").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹200").length).toBeGreaterThan(0);
    expect(screen.getAllByText(t("admin.audit.table.details")).length).toBeGreaterThan(0);
  });

  it("uses the filtered empty state when filters are applied", async () => {
    await renderPage({ action: "money.expense" });

    expect(screen.getByText(t("admin.audit.states.filteredEmptyTitle"))).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("link", { name: t("admin.audit.filters.clear") })
        .some((link) => link.getAttribute("href") === "/admin/audit"),
    ).toBe(true);
  });

  it("warns about an inverted date range", async () => {
    await renderPage({ from: "2026-12-22", to: "2026-12-01" });

    expect(screen.getByText(t("admin.audit.filters.rangeWarning"))).toBeInTheDocument();
    expect(auditService.loadAuditPage).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ rangeProblem: "order" }),
    );
  });

  it("shows the load error with a retry that keeps the filters", async () => {
    auditService.loadAuditPage.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage({ actor: "owner", page: "2" });

    expect(screen.getByText(t("admin.audit.states.errorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.audit.states.retry") })).toHaveAttribute(
      "href",
      "/admin/audit?actor=owner&page=2",
    );
  });

  it("explains a forbidden role without a dead retry", async () => {
    auditService.loadAuditPage.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.audit.states.forbiddenTitle"))).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.audit.states.retry") }),
    ).not.toBeInTheDocument();
  });

  it("links the previous and next pages with the filters kept", async () => {
    auditService.loadAuditPage.mockResolvedValue({
      status: "ok",
      data: view({
        entries: [entry()],
        pageInfo: {
          page: 2,
          pageSize: 25,
          total: 60,
          pageCount: 3,
          from: 26,
          to: 50,
          hasPrevious: true,
          hasNext: true,
        },
      }),
    });

    await renderPage({ actor: "owner" });

    expect(screen.getByRole("link", { name: t("admin.audit.pager.previous") })).toHaveAttribute(
      "href",
      "/admin/audit?actor=owner",
    );
    expect(screen.getByRole("link", { name: t("admin.audit.pager.next") })).toHaveAttribute(
      "href",
      "/admin/audit?actor=owner&page=3",
    );
    expect(
      screen.getByText(new RegExp(t("admin.audit.pager.range", { from: 26, to: 50, total: 60 }))),
    ).toBeInTheDocument();
  });

  it("denies a receptionist before loading anything", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/denied"));

    await expect(renderPage()).rejects.toThrow("redirect:/admin/denied");
    expect(auditService.loadAuditPage).not.toHaveBeenCalled();
  });
});
