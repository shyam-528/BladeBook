import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const customersService = vi.hoisted(() => ({ loadCustomersList: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-customers", () => customersService);

import { customerPageInfo } from "@/lib/admin/customers";
import { t } from "@/lib/messages";
import type { CustomersList } from "@/lib/server/admin-customers";

import AdminCustomersPage from "./page";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";

function list(overrides: Partial<CustomersList> = {}): CustomersList {
  return {
    rows: [],
    query: "",
    pageInfo: customerPageInfo(0, 1),
    canRevealMobile: true,
    canEditNotes: true,
    ...overrides,
  };
}

async function renderPage(params: Record<string, string> = {}) {
  const ui = await AdminCustomersPage({
    searchParams: Promise.resolve(params),
  } as never);
  render(ui);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  customersService.loadCustomersList.mockResolvedValue({ status: "ok", data: list() });
});

describe("Customers list page", () => {
  it("renders one h1 and the empty state", async () => {
    await renderPage();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Customers" })).toBeInTheDocument();
    expect(screen.getByText(t("admin.customers.states.emptyTitle"))).toBeInTheDocument();
  });

  it("keeps the search text and shows the no-results state", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "ok",
      data: list({ query: "zzz" }),
    });

    await renderPage({ q: "zzz" });

    expect(screen.getByRole("searchbox")).toHaveValue("zzz");
    expect(screen.getByText(t("admin.customers.states.noResultsTitle"))).toBeInTheDocument();
    expect(customersService.loadCustomersList).toHaveBeenCalledWith(ACTOR, {
      query: "zzz",
      page: 1,
    });
  });

  it("shows the error state with a retry", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "raw", status: 503 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.customers.states.errorTitle"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("admin.customers.states.retry") })).toHaveAttribute(
      "href",
      "/admin/customers",
    );
  });

  it("explains a forbidden role without a dead retry", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    await renderPage();

    expect(screen.getByText(t("admin.customers.states.forbiddenTitle"))).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("renders a customer with a masked mobile, consent text and counts", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "ok",
      data: list({
        rows: [
          {
            id: CUSTOMER_ID,
            loginId: "member_one",
            fullName: "Test Customer",
            mobileMasked: "+91 ••••• 3210",
            upcomingCount: 2,
            lastVisitAt: "2026-12-10T05:00:00.000Z",
            noShowCount: 1,
            consent: { booking: true, marketing: false },
          },
        ],
        pageInfo: customerPageInfo(1, 1),
      }),
    });

    await renderPage();

    expect(screen.getByRole("heading", { level: 2, name: "Test Customer" })).toBeInTheDocument();
    expect(screen.getByText("Mobile: +91 ••••• 3210")).toBeInTheDocument();
    expect(screen.queryByText("+919876543210")).not.toBeInTheDocument();
    expect(screen.getByText("Booking updates: On")).toBeInTheDocument();
    expect(screen.getByText("Marketing: Off")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Test Customer" })).toHaveAttribute(
      "href",
      `/admin/customers/${CUSTOMER_ID}`,
    );
  });

  it("paginates with the search text kept", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "ok",
      data: list({
        rows: [
          {
            id: CUSTOMER_ID,
            loginId: "member_one",
            fullName: "Priya",
            mobileMasked: "+91 ••••• 3210",
            upcomingCount: 0,
            lastVisitAt: null,
            noShowCount: 0,
            consent: { booking: false, marketing: false },
          },
        ],
        query: "priya",
        pageInfo: customerPageInfo(45, 2),
      }),
    });

    await renderPage({ q: "priya", page: "2" });

    expect(screen.getByRole("link", { name: t("admin.customers.list.previous") })).toHaveAttribute(
      "href",
      "/admin/customers?q=priya",
    );
    expect(screen.getByRole("link", { name: t("admin.customers.list.next") })).toHaveAttribute(
      "href",
      "/admin/customers?q=priya&page=3",
    );
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    expect(screen.getByText("Showing 21-40 of 45 customers.")).toBeInTheDocument();
  });

  it("explains an empty page past the end of the list", async () => {
    customersService.loadCustomersList.mockResolvedValue({
      status: "ok",
      data: list({ pageInfo: customerPageInfo(45, 9) }),
    });

    await renderPage({ page: "9" });

    expect(screen.getByText(t("admin.customers.states.emptyPageTitle"))).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: t("admin.customers.states.backToFirstPage") }),
    ).toHaveAttribute("href", "/admin/customers");
  });
});
