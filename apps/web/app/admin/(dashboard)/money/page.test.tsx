import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const moneyService = vi.hoisted(() => ({
  loadMoneyDay: vi.fn(),
  loadPaymentHistory: vi.fn(),
  loadExpenses: vi.fn(),
  loadCommission: vi.fn(),
}));

vi.mock("@/app/admin/today-actions", () => ({ collectPaymentAction: vi.fn() }));
vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-money", () => moneyService);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { CASH_UP_METHODS } from "@/lib/domain/cashup";
import { t } from "@/lib/messages";
import type { CashUpView, MoneyDayView } from "@/lib/server/admin-money";

import AdminMoneyPage from "./page";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const RECEPTIONIST = {
  staffId: "staff-desk",
  displayName: "Desk",
  role: "receptionist" as const,
};

function cashUp(): CashUpView {
  return {
    capturedPaise: 0,
    refundedPaise: 0,
    netPaise: 0,
    byMethod: CASH_UP_METHODS.map((method) => ({
      method,
      capturedPaise: 0,
      refundedPaise: 0,
      netPaise: 0,
    })),
    byStaff: [],
    unpaid: [],
    counts: { paymentsCounted: 0, refundsCounted: 0, pendingRefundsPaise: 0, unpaidCount: 0 },
  };
}

function dayView(overrides: Partial<MoneyDayView> = {}): MoneyDayView {
  return { day: "2026-12-22", payments: [], refunds: [], cashUp: cashUp(), ...overrides };
}

async function renderPage(params: Record<string, string> = {}) {
  const ui = await AdminMoneyPage({ searchParams: Promise.resolve(params) } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(OWNER);
  moneyService.loadMoneyDay.mockResolvedValue({ status: "ok", data: dayView() });
  moneyService.loadExpenses.mockResolvedValue({
    status: "ok",
    data: { day: "2026-12-22", rows: [], totalPaise: 0, canCreate: true },
  });
  moneyService.loadCommission.mockResolvedValue({
    status: "ok",
    data: {
      from: "2026-12-01",
      to: "2026-12-22",
      rules: [],
      rows: [],
      totalBasePaise: 0,
      totalCommissionPaise: 0,
      linesWithoutRule: 0,
      completedLines: 0,
    },
  });
});

describe("Money page", () => {
  it("renders one h1, the tabs and the empty payments state", async () => {
    await renderPage({ tab: "payments", date: "2026-12-22" });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Money" })).toBeInTheDocument();
    expect(screen.getByText(t("admin.money.payments.emptyTitle"))).toBeInTheDocument();
    expect(screen.getByLabelText(t("admin.money.date.label"))).toHaveValue("2026-12-22");
  });

  it("hides Expenses and Commission from a receptionist", async () => {
    adminAuth.requireAdminArea.mockResolvedValue(RECEPTIONIST);

    await renderPage({ tab: "payments", date: "2026-12-22" });

    expect(screen.getByRole("link", { name: t("admin.money.tabs.payments") })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.money.tabs.export") })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.money.tabs.expenses") }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.money.tabs.commission") }),
    ).not.toBeInTheDocument();
  });

  it("shows a payment with a masked mobile and no raw number", async () => {
    moneyService.loadMoneyDay.mockResolvedValue({
      status: "ok",
      data: dayView({
        payments: [
          {
            id: "p1",
            occurredAt: "2026-12-22T05:00:00.000Z",
            appointmentId: "a1",
            customerName: "Kumar",
            mobileMasked: "+91 ••••• 3210",
            barberName: "Barber A",
            method: "cash",
            status: "captured",
            purpose: "full",
            amountPaise: 20_000,
            providerRef: "pay_1",
            providerStatus: "captured",
          },
        ],
      }),
    });

    await renderPage({ tab: "payments", date: "2026-12-22" });

    expect(screen.getAllByText("+91 ••••• 3210").length).toBeGreaterThan(0);
    expect(screen.queryByText("+919876543210")).not.toBeInTheDocument();
    expect(screen.getAllByText("₹200").length).toBeGreaterThan(0);
  });

  it("notes an invalid date and falls back to today", async () => {
    await renderPage({ tab: "payments", date: "2026-02-30" });

    expect(screen.getByText(t("admin.money.date.invalid"))).toBeInTheDocument();
  });

  it("shows the load error with a retry", async () => {
    moneyService.loadMoneyDay.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage({ tab: "payments", date: "2026-12-22" });

    expect(screen.getByText(t("admin.money.states.errorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.money.states.retry") })).toHaveAttribute(
      "href",
      "/admin/money?tab=payments&date=2026-12-22",
    );
  });

  it("explains a forbidden role without a dead retry", async () => {
    moneyService.loadMoneyDay.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    await renderPage({ tab: "payments", date: "2026-12-22" });

    expect(screen.getByText(t("admin.money.states.forbiddenTitle"))).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: t("admin.money.states.retry") }),
    ).not.toBeInTheDocument();
  });

  it("renders the cash-up totals and the unpaid empty state", async () => {
    await renderPage({ tab: "cashup", date: "2026-12-22" });

    expect(screen.getByRole("heading", { level: 2, name: "Cash-up" })).toBeInTheDocument();
    expect(screen.getByText(t("admin.money.cashup.unpaidEmpty"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.money.cashup.methodNote"))).toBeInTheDocument();
  });

  it("renders the expense form for the owner", async () => {
    await renderPage({ tab: "expenses", date: "2026-12-22" });

    expect(screen.getByText(t("admin.money.expenses.emptyTitle"))).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: t("admin.money.expenses.form.submit") }),
    ).toBeInTheDocument();
  });

  it("renders the commission range form and empty state", async () => {
    await renderPage({ tab: "commission", from: "2026-12-01", to: "2026-12-22" });

    expect(moneyService.loadCommission).toHaveBeenCalledWith(OWNER, "2026-12-01", "2026-12-22");
    expect(screen.getByText(t("admin.money.commission.rulesEmpty"))).toBeInTheDocument();
    expect(screen.getByText(t("admin.money.commission.computedEmpty"))).toBeInTheDocument();
  });

  it("renders the export download link for the range", async () => {
    await renderPage({ tab: "export", from: "2026-12-01", to: "2026-12-22" });

    expect(screen.getByRole("link", { name: t("admin.money.export.download") })).toHaveAttribute(
      "href",
      "/admin/money/export?from=2026-12-01&to=2026-12-22",
    );
  });

  it("reports a reversed range on the export tab", async () => {
    await renderPage({ tab: "export", from: "2026-12-22", to: "2026-12-01" });

    expect(screen.getByText(t("admin.money.range.order"))).toBeInTheDocument();
  });
});

it("shows the full ledger with links to both neighbouring pages", async () => {
  moneyService.loadPaymentHistory.mockResolvedValue({
    status: "ok",
    data: {
      hasMore: true,
      payments: [
        {
          id: "test",
          customerName: "Guest",
          method: "upi",
          occurredAt: "2026-12-22T04:00:00Z",
          amountPaise: 20000,
          appointmentId: null,
          mobileMasked: null,
          barberName: "Stylist",
          status: "captured",
          purpose: "full",
          collectedBy: "Cashier",
          providerStatus: null,
        },
      ],
    },
  });
  await renderPage({ tab: "payments", history: "all", page: "2" });
  expect(moneyService.loadPaymentHistory).toHaveBeenCalledWith(OWNER, 2);
  expect(screen.getByRole("link", { name: "Older" })).toHaveAttribute(
    "href",
    "/admin/money?tab=payments&history=all&page=3",
  );
  expect(screen.getByRole("link", { name: "Newer" })).toHaveAttribute(
    "href",
    "/admin/money?tab=payments&history=all&page=1",
  );
  expect(screen.getAllByText("Cashier").length).toBeGreaterThan(0);
});
